//! AI reference uploads.
//!
//! Local files the author attaches to the AI workflow as *reference material*.
//! They live in the project's editor state directory (`.webgal-editor/ai-uploads/`),
//! never inside `game/`, so they are not exported, not served by the runtime, and
//! never become playable project files. Agent tools may read their text content;
//! turning a reference into scene/asset changes still goes through the normal
//! staged change-set approval path.

mod pages;

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use unicode_casefold::UnicodeCaseFold;

/// Largest single reference file accepted, in bytes.
pub const MAX_UPLOAD_BYTES: u64 = 20 * 1024 * 1024;
pub const MAX_TOTAL_UPLOAD_BYTES: u64 = 100 * 1024 * 1024;
/// Largest number of reference files kept per project.
pub const MAX_UPLOAD_COUNT: usize = 50;
/// Text extensions readable as reference material.
pub const SUPPORTED_EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "json", "csv", "tsv", "yaml", "yml", "xml", "html", "htm", "log",
    "srt", "ini", "toml",
];

const SUMMARY_CHARS: usize = 200;
const DEFAULT_READ_LINES: usize = 200;
const MAX_READ_LINES: usize = 800;
const MAX_READ_CHARS: usize = 12_000;
const MAX_MATCH_CHARS: usize = 800;
const MAX_CONTEXT_CHARS: usize = 200;
const MAX_STORED_STEM_CHARS: usize = 60;

/// One stored reference file, as shown in the UI and to the agent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiUpload {
    pub id: String,
    /// Original file name chosen by the user.
    pub name: String,
    /// File name inside the store directory.
    pub stored_name: String,
    pub extension: String,
    pub size: u64,
    pub char_count: usize,
    pub line_count: usize,
    /// Short single-line preview used for listings and agent context.
    pub summary: String,
    /// Unix milliseconds, as a string (same convention as snapshots).
    pub imported_at: String,
}

/// A slice of one reference file's text.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiUploadContent {
    pub id: String,
    pub name: String,
    pub text: String,
    pub from_line: usize,
    pub to_line: usize,
    pub total_lines: usize,
    pub truncated: bool,
    /// Zero-based character offset used for the first returned line.
    pub from_char: usize,
    /// Cursor for continuing a character-truncated line.
    pub next_line: Option<usize>,
    pub next_char: Option<usize>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct UploadIndex {
    #[serde(default)]
    uploads: Vec<AiUpload>,
}

fn editor_dir(project_path: &str) -> PathBuf {
    PathBuf::from(project_path).join(".webgal-editor")
}

fn uploads_dir(project_path: &str) -> PathBuf {
    editor_dir(project_path).join("ai-uploads")
}

fn index_path(project_path: &str) -> PathBuf {
    uploads_dir(project_path).join("index.json")
}

fn canonical_uploads_dir(project_path: &str, create: bool) -> Result<PathBuf, String> {
    let project = PathBuf::from(project_path)
        .canonicalize()
        .map_err(|e| format!("无法解析项目目录 {project_path}: {e}"))?;
    let dir = uploads_dir(project_path);
    if create {
        fs::create_dir_all(&dir)
            .map_err(|e| format!("创建参考文件目录失败 {}: {e}", dir.display()))?;
    } else if !dir.exists() {
        return Err(format!("参考文件目录不存在: {}", dir.display()));
    }
    if fs::symlink_metadata(&dir)
        .map_err(|e| format!("读取参考文件目录信息失败 {}: {e}", dir.display()))?
        .file_type()
        .is_symlink()
    {
        return Err("参考文件目录不能是符号链接。".to_string());
    }
    let canonical = dir
        .canonicalize()
        .map_err(|e| format!("无法解析参考文件目录 {}: {e}", dir.display()))?;
    if !canonical.starts_with(&project) {
        return Err("参考文件目录超出项目范围。".to_string());
    }
    Ok(canonical)
}

fn checked_index_path(project_path: &str, create_dir: bool) -> Result<PathBuf, String> {
    let root = canonical_uploads_dir(project_path, create_dir)?;
    let path = index_path(project_path);
    if let Ok(metadata) = fs::symlink_metadata(&path) {
        if metadata.file_type().is_symlink() {
            return Err("参考文件索引不能是符号链接。".to_string());
        }
        let canonical = path
            .canonicalize()
            .map_err(|e| format!("无法解析参考文件索引 {}: {e}", path.display()))?;
        if !canonical.starts_with(root) {
            return Err("参考文件索引超出上传目录。".to_string());
        }
    }
    Ok(path)
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn read_index(project_path: &str) -> Result<UploadIndex, String> {
    let path = index_path(project_path);
    if !path.exists() {
        return Ok(UploadIndex::default());
    }
    let path = checked_index_path(project_path, false)?;
    let source = fs::read_to_string(&path)
        .map_err(|e| format!("读取参考文件索引失败 {}: {e}", path.display()))?;
    serde_json::from_str(&source)
        .map_err(|e| format!("解析参考文件索引失败 {}: {e}", path.display()))
}

fn write_index(project_path: &str, index: &UploadIndex) -> Result<(), String> {
    let path = checked_index_path(project_path, true)?;
    let source = serde_json::to_string_pretty(index).map_err(|e| e.to_string())?;
    crate::json_store::write_crash_safe(&path, source.as_bytes())
        .map_err(|e| format!("写入参考文件索引失败: {e}"))
}

fn format_size(bytes: u64) -> String {
    if bytes >= 1024 * 1024 {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    } else if bytes >= 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{bytes} B")
    }
}

fn extension_of(name: &str) -> String {
    Path::new(name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase()
}

/// Reject anything we cannot read back as text, with a message that says what to do.
fn validate_extension(name: &str) -> Result<String, String> {
    let ext = extension_of(name);
    if ext.is_empty() {
        return Err(format!(
            "「{name}」没有扩展名，无法判断类型。支持的参考文件类型：{}。",
            SUPPORTED_EXTENSIONS.join(", ")
        ));
    }
    if !SUPPORTED_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "不支持的参考文件类型 .{ext}。目前只支持文本类文件：{}。图片/音频请通过素材库导入。",
            SUPPORTED_EXTENSIONS.join(", ")
        ));
    }
    Ok(ext)
}

/// Keep letters, digits, CJK and a few separators; everything else becomes `_`.
/// The result is always a single path component.
fn sanitize_stored_name(id: &str, original: &str) -> String {
    let path = Path::new(original);
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("reference");
    let ext = extension_of(original);
    let mut cleaned = String::new();
    for ch in stem.chars().take(MAX_STORED_STEM_CHARS) {
        if ch.is_alphanumeric() || ch == '-' || ch == '_' {
            cleaned.push(ch);
        } else {
            cleaned.push('_');
        }
    }
    let cleaned = cleaned.trim_matches('_').to_string();
    let stem = if cleaned.is_empty() {
        "reference".to_string()
    } else {
        cleaned
    };
    if ext.is_empty() {
        format!("{id}-{stem}")
    } else {
        format!("{id}-{stem}.{ext}")
    }
}

fn decode_text(bytes: &[u8], name: &str) -> Result<String, String> {
    let invalid = || format!("「{name}」编码无效，请另存为 UTF-8 文本后重新上传。");
    let binary = || format!("「{name}」包含二进制数据，请上传纯文本文件。");
    let text = if let Some(payload) = bytes.strip_prefix(b"\xef\xbb\xbf") {
        std::borrow::Cow::Borrowed(std::str::from_utf8(payload).map_err(|_| invalid())?)
    } else if let Ok(utf8) = std::str::from_utf8(bytes) {
        std::borrow::Cow::Borrowed(utf8)
    } else {
        let (encoding, payload) = match bytes {
            [0xff, 0xfe, rest @ ..] => (encoding_rs::UTF_16LE, rest),
            [0xfe, 0xff, rest @ ..] => (encoding_rs::UTF_16BE, rest),
            _ if bytes.contains(&0) => return Err(binary()),
            _ => (encoding_rs::GB18030, bytes),
        };
        encoding
            .decode_without_bom_handling_and_without_replacement(payload)
            .ok_or_else(invalid)?
    };
    if text
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\t' | '\r' | '\n' | '\x0c'))
    {
        return Err(binary());
    }
    if text.contains('\r') {
        Ok(text.replace("\r\n", "\n").replace('\r', "\n"))
    } else {
        Ok(text.into_owned())
    }
}

fn summarize(text: &str) -> String {
    let mut chars = text
        .split_whitespace()
        .enumerate()
        .flat_map(|(i, word)| (i > 0).then_some(' ').into_iter().chain(word.chars()));
    let mut summary: String = chars.by_ref().take(SUMMARY_CHARS).collect();
    if chars.next().is_some() {
        summary.push('…');
    }
    summary
}

fn unique_id(index: &UploadIndex) -> String {
    let base = now_millis();
    let mut suffix = 0u32;
    loop {
        let id = if suffix == 0 {
            format!("ref-{base}")
        } else {
            format!("ref-{base}-{suffix}")
        };
        if !index.uploads.iter().any(|upload| upload.id == id) {
            return id;
        }
        suffix += 1;
    }
}

fn stored_path(project_path: &str, upload: &AiUpload) -> Result<PathBuf, String> {
    let name = Path::new(&upload.stored_name);
    if upload.stored_name.is_empty()
        || name.components().count() != 1
        || upload.stored_name.contains('\\')
        || upload.stored_name.contains('/')
    {
        return Err(format!("无效的参考文件名: {}", upload.stored_name));
    }
    Ok(uploads_dir(project_path).join(&upload.stored_name))
}

fn stored_metadata(project_path: &str, upload: &AiUpload) -> Result<(PathBuf, u64), String> {
    let root = canonical_uploads_dir(project_path, false)?;
    let path = stored_path(project_path, upload)?;
    let metadata = fs::symlink_metadata(&path)
        .map_err(|e| format!("读取参考文件信息失败 {}: {e}", path.display()))?;
    if metadata.file_type().is_symlink() {
        return Err(format!("参考文件不能是符号链接: {}", upload.name));
    }
    if !metadata.is_file() {
        return Err(format!("参考文件不是普通文件: {}", upload.name));
    }
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("无法解析参考文件路径 {}: {e}", path.display()))?;
    if !canonical.starts_with(root) {
        return Err(format!("参考文件超出上传目录: {}", upload.name));
    }
    Ok((canonical, metadata.len()))
}

fn checked_stored_file(project_path: &str, upload: &AiUpload) -> Result<(PathBuf, u64), String> {
    let (path, size) = stored_metadata(project_path, upload)?;
    if size > MAX_UPLOAD_BYTES {
        return Err(format!(
            "「{}」当前大小为 {}，超过参考文件上限 {}。请删除后重新上传。",
            upload.name,
            format_size(size),
            format_size(MAX_UPLOAD_BYTES)
        ));
    }
    Ok((path, size))
}

// Older indexes recorded source bytes before transcoding and newline normalization.
fn current_index_locked(project_path: &str) -> Result<UploadIndex, String> {
    let index = read_index(project_path)?;
    let previous_count = index.uploads.len();
    let mut current = Vec::with_capacity(index.uploads.len());
    for mut upload in index.uploads {
        let path = stored_path(project_path, &upload)?;
        if matches!(fs::symlink_metadata(path), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
        {
            continue;
        }
        upload.size = stored_metadata(project_path, &upload)?.1;
        current.push(upload);
    }
    let index = UploadIndex { uploads: current };
    if index.uploads.len() != previous_count {
        write_index(project_path, &index)?;
    }
    Ok(index)
}

#[tauri::command]
pub async fn list_ai_uploads(project_path: String) -> Result<Vec<AiUpload>, String> {
    tauri::async_runtime::spawn_blocking(move || list_ai_uploads_blocking(project_path))
        .await
        .map_err(|error| format!("参考资料后台任务失败：{error}"))?
}

fn list_ai_uploads_blocking(project_path: String) -> Result<Vec<AiUpload>, String> {
    let mut uploads = crate::project_lock::with_project_lock(Path::new(&project_path), || {
        current_index_locked(&project_path)
    })?
    .uploads;
    uploads.sort_by(|a, b| b.imported_at.cmp(&a.imported_at));
    Ok(uploads)
}

/// Copy one local text file into the project's reference store.
#[tauri::command]
pub async fn import_ai_upload(
    project_path: String,
    source_path: String,
) -> Result<AiUpload, String> {
    tauri::async_runtime::spawn_blocking(move || {
        import_ai_upload_blocking(project_path, source_path)
    })
    .await
    .map_err(|error| format!("参考资料后台任务失败：{error}"))?
}

fn import_ai_upload_blocking(
    project_path: String,
    source_path: String,
) -> Result<AiUpload, String> {
    if !PathBuf::from(&project_path).join("game").is_dir() {
        return Err(format!("无效的项目目录：{project_path}"));
    }
    let source = PathBuf::from(&source_path);
    let name = source
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| format!("无法解析文件名：{source_path}"))?
        .to_string();
    if !source.is_file() {
        return Err(format!("找不到文件：{source_path}"));
    }

    let extension = validate_extension(&name)?;
    let metadata = source
        .metadata()
        .map_err(|e| format!("读取文件信息失败 {source_path}: {e}"))?;
    if metadata.len() > MAX_UPLOAD_BYTES {
        return Err(format!(
            "「{name}」过大（{}），单个参考文件上限 {}。请裁剪内容或拆分为多个文件后再上传。",
            format_size(metadata.len()),
            format_size(MAX_UPLOAD_BYTES)
        ));
    }
    if metadata.len() == 0 {
        return Err(format!("「{name}」是空文件，没有可参考的内容。"));
    }

    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    fs::File::open(&source)
        .and_then(|file| file.take(MAX_UPLOAD_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("读取文件失败 {source_path}: {e}"))?;
    if bytes.len() as u64 > MAX_UPLOAD_BYTES {
        return Err(format!(
            "「{name}」过大，单个参考文件上限 {}。",
            format_size(MAX_UPLOAD_BYTES)
        ));
    }
    let text = decode_text(&bytes, &name)?;
    let size = text.len() as u64;
    if size == 0 {
        return Err(format!("「{name}」是空文件，没有可参考的内容。"));
    }
    if size > MAX_UPLOAD_BYTES {
        return Err(format!(
            "「{name}」转为 UTF-8 后过大（{}），上限 {}。请拆分后上传。",
            format_size(size),
            format_size(MAX_UPLOAD_BYTES)
        ));
    }

    let char_count = text.chars().count();
    let pages = pages::Index::build(&text);
    let line_count = pages.lines;
    let summary = summarize(&text);
    // Serialize quota validation and publication, keeping decoding outside the lock.
    crate::project_lock::with_project_lock(Path::new(&project_path), || {
        let mut index = current_index_locked(&project_path)?;
        if index.uploads.len() >= MAX_UPLOAD_COUNT {
            return Err(format!(
                "参考文件数量已达上限（{MAX_UPLOAD_COUNT} 个）。请先删除不再需要的参考文件。"
            ));
        }
        let used = index
            .uploads
            .iter()
            .fold(0u64, |sum, u| sum.saturating_add(u.size));
        if used.saturating_add(size) > MAX_TOTAL_UPLOAD_BYTES {
            return Err(format!(
                "上传「{name}」将超出项目参考资料容量，已用 {} / {}。请先删除不再需要的参考文件。",
                format_size(used),
                format_size(MAX_TOTAL_UPLOAD_BYTES)
            ));
        }

        let id = unique_id(&index);
        let upload = AiUpload {
            stored_name: sanitize_stored_name(&id, &name),
            id,
            name,
            extension,
            size,
            char_count,
            line_count,
            summary,
            imported_at: now_millis().to_string(),
        };

        let root = canonical_uploads_dir(&project_path, true)?;
        stored_path(&project_path, &upload)?;
        let target = root.join(&upload.stored_name);
        let mut target_file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|e| format!("创建参考文件失败 {}: {e}", target.display()))?;
        if let Err(e) = target_file
            .write_all(text.as_bytes())
            .and_then(|_| target_file.sync_all())
        {
            drop(target_file);
            let _ = fs::remove_file(&target);
            return Err(format!("保存参考文件失败 {}: {e}", target.display()));
        }
        index.uploads.push(upload.clone());
        if let Err(e) = write_index(&project_path, &index) {
            let _ = fs::remove_file(&target);
            return Err(e);
        }
        drop(target_file);
        pages::prime(&target, size, pages);
        Ok(upload)
    })
}

fn resolve_upload(project_path: &str, id: &str) -> Result<(AiUpload, PathBuf, u64), String> {
    let mut index = read_index(project_path)?;
    let position = index
        .uploads
        .iter()
        .position(|upload| upload.id == id)
        .or_else(|| index.uploads.iter().position(|upload| upload.name == id))
        .ok_or_else(|| format!("找不到参考文件：{id}。请先在 AI 面板上传，或用列表中的 id。"))?;
    let upload = index.uploads.swap_remove(position);
    let (path, size) = checked_stored_file(project_path, &upload)?;
    Ok((upload, path, size))
}

// Continue scanning after the result fills to validate the complete UTF-8
// stream and report an exact line count even for manually edited files.
fn scan_upload(
    project_path: &str,
    id: &str,
    mut visit: impl FnMut(usize, &str),
) -> Result<(AiUpload, usize), String> {
    let (upload, path, size) = resolve_upload(project_path, id)?;
    let file =
        fs::File::open(&path).map_err(|e| format!("打开参考文件失败 {}: {e}", upload.name))?;
    let mut reader = BufReader::new(file.take(size + 1));
    let mut line = String::new();
    let mut count = 0;
    let mut bytes = 0;
    loop {
        line.clear();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("读取 UTF-8 参考文件失败 {}: {e}", upload.name))?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        count += 1;
        let text = line
            .strip_suffix("\r\n")
            .or_else(|| line.strip_suffix('\n'))
            .unwrap_or(&line);
        visit(count, text);
    }
    if bytes != size {
        return Err(format!(
            "「{}」在读取期间发生变化，请重试或重新上传。",
            upload.name
        ));
    }
    Ok((upload, count))
}

/// Read a page of one reference file's text. Self-truncates so an agent read
/// can never blow up the context window.
#[tauri::command]
pub async fn read_ai_upload(
    project_path: String,
    id: String,
    from_line: Option<usize>,
    max_lines: Option<usize>,
    from_char: Option<usize>,
) -> Result<AiUploadContent, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_ai_upload_blocking(project_path, id, from_line, max_lines, from_char)
    })
    .await
    .map_err(|error| format!("参考资料后台任务失败：{error}"))?
}

fn read_ai_upload_blocking(
    project_path: String,
    id: String,
    from_line: Option<usize>,
    max_lines: Option<usize>,
    from_char: Option<usize>,
) -> Result<AiUploadContent, String> {
    let start = from_line.unwrap_or(1).max(1);
    let start_char = from_char.unwrap_or(0);
    let limit = max_lines
        .unwrap_or(DEFAULT_READ_LINES)
        .clamp(1, MAX_READ_LINES);
    let mut body = String::new();
    let mut available = MAX_READ_CHARS;
    let mut last_line = 0;
    let mut next_cursor = None;
    let (upload, path, size) = resolve_upload(&project_path, &id)?;
    let total_lines = pages::visit_page(&path, size, start, start_char, |number, line, base| {
        if number - start == limit || (number > start && available <= 1) {
            next_cursor = Some((number, 0));
            return false;
        }
        if number > start {
            body.push('\n');
            available -= 1;
        }
        let offset = if number == start { start_char } else { 0 };
        let mut chars = line.chars().skip(offset - base);
        let budget = available;
        for ch in chars.by_ref().take(available) {
            body.push(ch);
            available -= 1;
        }
        if chars.next().is_some() {
            next_cursor = Some((number, offset + budget));
        }
        last_line = number;
        next_cursor.is_none()
    })?;

    Ok(AiUploadContent {
        id: upload.id,
        name: upload.name,
        text: body,
        from_line: start,
        to_line: if start > total_lines {
            total_lines
        } else {
            last_line
        },
        total_lines,
        truncated: start <= total_lines && (next_cursor.is_some() || start > 1 || start_char > 0),
        from_char: start_char,
        next_line: next_cursor.map(|cursor| cursor.0),
        next_char: next_cursor.map(|cursor| cursor.1),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiUploadMatch {
    line: usize,
    from_char: usize,
    text: String,
    before: Vec<String>,
    after: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiUploadSearch {
    id: String,
    name: String,
    matches: Vec<AiUploadMatch>,
    total_lines: usize,
    truncated: bool,
}

fn excerpt(line: &str, start: usize, limit: usize) -> (String, bool) {
    let mut chars = line.chars().skip(start);
    let text = chars.by_ref().take(limit).collect();
    (text, start > 0 || chars.next().is_some())
}

// Case folding can expand one character into several. Map the byte position
// back to the original line so long-line excerpts include the actual hit.
fn match_offset(line: &str, query: &str) -> Option<usize> {
    if line.is_ascii() {
        return line.to_ascii_lowercase().find(query);
    }
    let position = line.case_fold().collect::<String>().find(query)?;
    let mut bytes = 0;
    line.chars().position(|ch| {
        bytes += ch.case_fold().map(char::len_utf8).sum::<usize>();
        bytes > position
    })
}

#[tauri::command]
pub async fn search_ai_upload(
    project_path: String,
    id: String,
    query: String,
    max_matches: Option<usize>,
    context_lines: Option<usize>,
) -> Result<AiUploadSearch, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search_ai_upload_blocking(project_path, id, query, max_matches, context_lines)
    })
    .await
    .map_err(|error| format!("参考资料后台任务失败：{error}"))?
}

fn search_ai_upload_blocking(
    project_path: String,
    id: String,
    query: String,
    max_matches: Option<usize>,
    context_lines: Option<usize>,
) -> Result<AiUploadSearch, String> {
    if query.trim().is_empty()
        || query.contains(['\r', '\n'])
        || query.chars().count() > MAX_MATCH_CHARS
    {
        return Err(format!(
            "请输入 1 至 {MAX_MATCH_CHARS} 个字符的单行搜索内容。"
        ));
    }
    let margin = (MAX_MATCH_CHARS - query.chars().count()) / 2;
    let query = query.case_fold().collect::<String>();
    let limit = max_matches.unwrap_or(20).clamp(1, 50);
    let context = context_lines.unwrap_or(1).min(3);
    let mut previous: VecDeque<(String, bool)> = VecDeque::with_capacity(context);
    let mut matches: Vec<AiUploadMatch> = Vec::new();
    let mut truncated = false;
    let mut more_hits = false;
    let (upload, total_lines) = scan_upload(&project_path, &id, |line, text| {
        if more_hits && matches.last().is_some_and(|hit| line - hit.line > context) {
            return;
        }
        let surrounding = (context > 0).then(|| excerpt(text, 0, MAX_CONTEXT_CHARS));
        if let Some((snippet, clipped)) = &surrounding {
            for hit in matches
                .iter_mut()
                .rev()
                .take_while(|hit| line - hit.line <= context)
            {
                hit.after.push(snippet.clone());
                truncated |= clipped;
            }
        }
        if let Some(offset) = match_offset(text, &query) {
            if matches.len() == limit {
                more_hits = true;
            } else {
                let from_char = offset
                    .saturating_sub(margin)
                    .min(text.chars().count().saturating_sub(MAX_MATCH_CHARS));
                let (text, clipped) = excerpt(text, from_char, MAX_MATCH_CHARS);
                truncated |= clipped;
                let before = previous
                    .iter()
                    .map(|(snippet, clipped)| {
                        truncated |= clipped;
                        snippet.clone()
                    })
                    .collect();
                matches.push(AiUploadMatch {
                    line,
                    from_char,
                    text,
                    before,
                    after: Vec::new(),
                });
            }
        }
        if let Some(snippet) = surrounding {
            if previous.len() == context {
                previous.pop_front();
            }
            previous.push_back(snippet);
        }
    })?;

    // Keep complete hits in file order. There are at most 50 bounded excerpts.
    let mut remaining = MAX_READ_CHARS;
    let keep = matches
        .iter()
        .take_while(|hit| {
            let size = hit.text.chars().count()
                + hit
                    .before
                    .iter()
                    .chain(&hit.after)
                    .map(|line| line.chars().count())
                    .sum::<usize>();
            if size > remaining {
                return false;
            }
            remaining -= size;
            true
        })
        .count();
    truncated |= more_hits || keep < matches.len();
    matches.truncate(keep);
    Ok(AiUploadSearch {
        id: upload.id,
        name: upload.name,
        matches,
        total_lines,
        truncated,
    })
}

/// Remove one reference file and its index entry.
#[tauri::command]
pub async fn delete_ai_upload(project_path: String, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || delete_ai_upload_blocking(project_path, id))
        .await
        .map_err(|error| format!("参考资料后台任务失败：{error}"))?
}

fn delete_ai_upload_blocking(project_path: String, id: String) -> Result<(), String> {
    crate::project_lock::with_project_lock(Path::new(&project_path), || {
        let mut index = read_index(&project_path)?;
        let position = index
            .uploads
            .iter()
            .position(|upload| upload.id == id)
            .ok_or_else(|| format!("找不到参考文件：{id}"))?;
        let upload = index.uploads.remove(position);
        let path = stored_path(&project_path, &upload)?;
        if path.exists() {
            fs::remove_file(&path)
                .map_err(|e| format!("删除参考文件失败 {}: {e}", path.display()))?;
        }
        write_index(&project_path, &index)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::{
        delete_ai_upload_blocking as delete_ai_upload,
        import_ai_upload_blocking as import_ai_upload, list_ai_uploads_blocking as list_ai_uploads,
        read_ai_upload_blocking as read_ai_upload, search_ai_upload_blocking as search_ai_upload,
    };

    struct TempProject(PathBuf);

    impl TempProject {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("ollaic-uploads-{tag}-{}", now_millis()));
            fs::create_dir_all(dir.join("game")).unwrap();
            Self(dir)
        }

        fn path(&self) -> String {
            self.0.to_string_lossy().to_string()
        }

        fn write_source(&self, name: &str, content: &[u8]) -> String {
            let path = self.0.join(name);
            fs::write(&path, content).unwrap();
            path.to_string_lossy().to_string()
        }
    }

    impl Drop for TempProject {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn normalizes_text_and_rejects_binary_or_malformed_encodings() {
        for bytes in [
            "中文\r\n行\r".as_bytes(),
            "\u{feff}中文\r\n行\r".as_bytes(),
            b"\xff\xfe\x2d\x4e\x87\x65\r\0\n\0\x4c\x88\r\0",
            b"\xfe\xff\x4e\x2d\x65\x87\0\r\0\n\x88\x4c\0\r",
            b"\xd6\xd0\xce\xc4\r\n\xd0\xd0\r",
        ] {
            assert_eq!(decode_text(bytes, "notes.txt").unwrap(), "中文\n行\n");
        }
        assert_eq!(
            decode_text(b"\x90\x30\x81\x30", "notes.txt").unwrap(),
            "\u{10000}"
        );
        for bytes in [
            b"a\0b".as_slice(),
            b"\xd6\xd0\0",
            b"\xd6\xd0\x01",
            b"\xff\xfe\0\xd8",
            b"\xfe\xff\0",
            b"\x81",
            b"\xef\xbb\xbf\x80",
        ] {
            assert!(decode_text(bytes, "bad.txt").is_err());
        }
    }

    #[test]
    fn limits_normalized_bytes_and_accounts_for_actual_storage() {
        let project = TempProject::new("quota");
        let source = project.write_source(
            "gbk.txt",
            &b"\xd6\xd0".repeat(MAX_UPLOAD_BYTES as usize / 3 + 1),
        );
        assert!(import_ai_upload(project.path(), source)
            .unwrap_err()
            .contains("转为 UTF-8"));

        for i in 0..5 {
            let source = project.write_source(&format!("{i}.txt"), b"x");
            let upload = import_ai_upload(project.path(), source).unwrap();
            let file = fs::File::options()
                .write(true)
                .open(stored_path(&project.path(), &upload).unwrap())
                .unwrap();
            file.set_len(MAX_UPLOAD_BYTES - if i == 4 { 3 } else { 0 })
                .unwrap();
        }
        let source = project.write_source("last.txt", b"\xef\xbb\xbfA\r\nB");
        let upload = import_ai_upload(project.path(), source.clone()).unwrap();
        assert_eq!(upload.size, 3);
        let err = import_ai_upload(project.path(), source.clone()).unwrap_err();
        assert!(
            err.contains("100.0 MB / 100.0 MB") && err.contains("删除"),
            "{err}"
        );
        delete_ai_upload(project.path(), upload.id).unwrap();
        import_ai_upload(project.path(), source).unwrap();
    }

    #[test]
    fn pages_by_unicode_character_and_counts_blank_and_remaining_lines() {
        let project = TempProject::new("pages");
        let body = format!(
            "首\n{}\n\n{}",
            "甲".repeat(MAX_READ_CHARS),
            "末\n".repeat(900)
        );
        let source = project.write_source("pages.txt", body.as_bytes());
        let upload = import_ai_upload(project.path(), source).unwrap();
        let page = |start, limit, offset| {
            read_ai_upload(
                project.path(),
                upload.id.clone(),
                Some(start),
                Some(limit),
                Some(offset),
            )
            .unwrap()
        };
        let first = page(0, 900, 0);
        assert_eq!(first.text.chars().count(), MAX_READ_CHARS);
        assert_eq!(
            (first.next_line, first.next_char),
            (Some(2), Some(MAX_READ_CHARS - 2))
        );
        assert_eq!(first.total_lines, 903);
        let second = page(2, 900, MAX_READ_CHARS - 2);
        assert!(second.text.starts_with("甲甲\n\n末"));
        assert_eq!(
            (second.to_line, second.next_line, second.next_char),
            (801, Some(802), Some(0))
        );
        let past = page(usize::MAX, 1, 22);
        assert_eq!(past.to_line, 903);
        assert!(!past.truncated && past.text.is_empty());
        assert_eq!(page(903, 0, 99).next_line, None);
    }

    #[test]
    fn sparse_pages_resume_inside_utf8_lines_and_refresh_after_replacement() {
        let project = TempProject::new("sparse");
        let body = format!("{}{}\nlast", "a\n".repeat(40_000), "🌙甲".repeat(60_000));
        let source = project.write_source("large.txt", body.as_bytes());
        let upload = import_ai_upload(project.path(), source).unwrap();
        let page = |line, column| {
            read_ai_upload(
                project.path(),
                upload.id.clone(),
                Some(line),
                None,
                Some(column),
            )
            .unwrap()
        };
        let middle = page(40_001, 60_001);
        assert_eq!(middle.total_lines, 40_002);
        assert_eq!(middle.text, "甲🌙".repeat(MAX_READ_CHARS / 2));
        assert_eq!(middle.next_char, Some(60_001 + MAX_READ_CHARS));
        assert_eq!(page(40_001, 119_998).text, "🌙甲\nlast");
        assert_eq!(page(40_002, 0).text, "last");
        fs::write(stored_path(&project.path(), &upload).unwrap(), "new\nbody").unwrap();
        let refreshed = page(2, 0);
        assert_eq!(refreshed.total_lines, 2);
        assert_eq!(refreshed.text, "body");
    }

    #[test]
    fn unicode_search_preserves_original_character_offsets() {
        let project = TempProject::new("fold");
        let body = format!("{}ΟΣ Straße{}", "ß".repeat(1000), "界".repeat(1000));
        let source = project.write_source("case.txt", body.as_bytes());
        let upload = import_ai_upload(project.path(), source).unwrap();
        for query in ["οσ", "ος", "STRASSE"] {
            let result =
                search_ai_upload(project.path(), upload.id.clone(), query.into(), None, None)
                    .unwrap();
            assert_eq!(result.matches.len(), 1);
            let hit = &result.matches[0];
            assert!(hit.text.contains("ΟΣ Straße"));
            assert_eq!(
                hit.text,
                body.chars()
                    .skip(hit.from_char)
                    .take(MAX_MATCH_CHARS)
                    .collect::<String>()
            );
        }
    }

    #[test]
    fn searches_literal_text_with_overlapping_context_and_exact_line_counts() {
        let project = TempProject::new("search");
        let source = project.write_source("story.txt", "a\n甲Ab.*\nab.*乙\n\nabxy\n".as_bytes());
        let upload = import_ai_upload(project.path(), source).unwrap();
        let search = |limit, context| {
            search_ai_upload(
                project.path(),
                upload.id.clone(),
                "AB.*".into(),
                limit,
                context,
            )
            .unwrap()
        };
        let result = serde_json::to_value(search(None, None)).unwrap();
        assert_eq!(result["totalLines"], 5);
        assert_eq!(result["truncated"], false);
        assert_eq!(
            result["matches"],
            serde_json::json!([
                {"line":2,"fromChar":0,"text":"甲Ab.*","before":["a"],"after":["ab.*乙"]},
                {"line":3,"fromChar":0,"text":"ab.*乙","before":["甲Ab.*"],"after":[""]}
            ])
        );
        let limited = search(Some(0), Some(10));
        assert!(limited.truncated);
        assert_eq!(limited.matches.len(), 1);
        assert_eq!(limited.matches[0].after, ["ab.*乙", "", "abxy"]);
        assert!(search_ai_upload(project.path(), upload.id, " ".into(), None, None).is_err());
    }

    #[test]
    fn bounds_search_results_and_retains_hits_inside_long_lines() {
        let project = TempProject::new("limits");
        let body = format!("{}NEEDLE{}\n", "界".repeat(1000), "a".repeat(500)).repeat(60);
        let source = project.write_source("big.txt", body.as_bytes());
        let upload = import_ai_upload(project.path(), source).unwrap();
        let result = search_ai_upload(
            project.path(),
            upload.id,
            "needle".into(),
            Some(100),
            Some(0),
        )
        .unwrap();
        assert_eq!(result.total_lines, 60);
        assert!(result.truncated);
        assert_eq!(result.matches.len(), MAX_READ_CHARS / MAX_MATCH_CHARS);
        assert!(result.matches.iter().all(|hit| hit.text.contains("NEEDLE")
            && hit.text.chars().count() == MAX_MATCH_CHARS
            && hit.before.is_empty()
            && hit.after.is_empty()));
        let short = format!("{}NEEDLE", "字".repeat(600));
        let source = project.write_source("short.txt", short.as_bytes());
        let upload = import_ai_upload(project.path(), source).unwrap();
        let result =
            search_ai_upload(project.path(), upload.id, "needle".into(), None, None).unwrap();
        assert!(!result.truncated);
        assert_eq!(result.matches[0].text, short);

        let source = project.write_source("many.txt", &b"x\n".repeat(60));
        let upload = import_ai_upload(project.path(), source).unwrap();
        for (requested, expected) in [(None, 20), (Some(100), 50)] {
            let result = search_ai_upload(
                project.path(),
                upload.id.clone(),
                "x".into(),
                requested,
                None,
            )
            .unwrap();
            assert_eq!(result.matches.len(), expected);
            assert!(result.truncated);
        }
    }

    #[test]
    fn imports_lists_reads_and_deletes_a_reference_file() {
        let project = TempProject::new("roundtrip");
        let source = project.write_source("设定集.md", "# 世界观\n第二行\n第三行\n".as_bytes());

        let upload = import_ai_upload(project.path(), source).unwrap();
        assert_eq!(upload.name, "设定集.md");
        assert_eq!(upload.extension, "md");
        assert_eq!(upload.line_count, 3);
        assert!(upload.summary.contains("世界观"));
        // Stored outside game/, so exports and the runtime never see it.
        assert!(PathBuf::from(project.path())
            .join(".webgal-editor/ai-uploads")
            .join(&upload.stored_name)
            .is_file());
        assert!(!PathBuf::from(project.path())
            .join("game")
            .join(&upload.stored_name)
            .exists());

        let listed = list_ai_uploads(project.path()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, upload.id);

        let content =
            read_ai_upload(project.path(), upload.id.clone(), Some(2), Some(1), None).unwrap();
        assert_eq!(content.text, "第二行");
        assert_eq!(content.total_lines, 3);
        assert!(content.truncated);

        delete_ai_upload(project.path(), upload.id).unwrap();
        assert!(list_ai_uploads(project.path()).unwrap().is_empty());
    }

    #[test]
    fn rejects_unsupported_oversized_and_binary_files() {
        let project = TempProject::new("reject");

        let image = project.write_source("bg.png", b"\x89PNG\r\n");
        let err = import_ai_upload(project.path(), image).unwrap_err();
        assert!(err.contains("不支持的参考文件类型 .png"), "{err}");

        let big = project.write_source("big.txt", &vec![b'a'; (MAX_UPLOAD_BYTES + 1) as usize]);
        let err = import_ai_upload(project.path(), big).unwrap_err();
        assert!(err.contains("过大"), "{err}");

        let binary = project.write_source("bad.txt", &[0xff, 0xfe, 0x00]);
        let err = import_ai_upload(project.path(), binary).unwrap_err();
        assert!(err.contains("UTF-8"), "{err}");

        let missing = project.0.join("nope.txt").to_string_lossy().to_string();
        let err = import_ai_upload(project.path(), missing).unwrap_err();
        assert!(err.contains("找不到文件"), "{err}");
    }

    #[test]
    fn stored_names_stay_inside_the_upload_directory() {
        let name = sanitize_stored_name("ref-1", "../../etc/passwd.txt");
        assert_eq!(name, "ref-1-passwd.txt");
        assert_eq!(Path::new(&name).components().count(), 1);

        let name = sanitize_stored_name("ref-2", "a b/c:d*e.md");
        assert!(!name.contains('/') && !name.contains('\\'));
        assert!(name.ends_with(".md"));
    }

    #[test]
    fn missing_files_are_pruned_from_the_index() {
        let project = TempProject::new("prune");
        let source = project.write_source("notes.txt", b"hello");
        let upload = import_ai_upload(project.path(), source).unwrap();

        fs::remove_file(stored_path(&project.path(), &upload).unwrap()).unwrap();
        assert!(list_ai_uploads(project.path()).unwrap().is_empty());
        assert!(read_index(&project.path()).unwrap().uploads.is_empty());
    }

    #[test]
    fn long_single_lines_can_be_read_with_a_character_cursor() {
        let project = TempProject::new("long-line");
        let source = project.write_source("compact.json", &vec![b'a'; MAX_READ_CHARS + 25]);
        let upload = import_ai_upload(project.path(), source).unwrap();

        let first = read_ai_upload(project.path(), upload.id.clone(), None, None, None).unwrap();
        assert_eq!(first.text.chars().count(), MAX_READ_CHARS);
        assert_eq!(first.next_line, Some(1));
        assert_eq!(first.next_char, Some(MAX_READ_CHARS));

        let second = read_ai_upload(
            project.path(),
            upload.id,
            first.next_line,
            None,
            first.next_char,
        )
        .unwrap();
        assert_eq!(second.text.chars().count(), 25);
        assert_eq!(second.from_char, MAX_READ_CHARS);
        assert_eq!(second.next_line, None);
    }

    #[test]
    fn rejects_a_stored_file_that_grows_past_the_limit() {
        let project = TempProject::new("grown-file");
        let source = project.write_source("notes.txt", b"hello");
        let upload = import_ai_upload(project.path(), source).unwrap();
        fs::write(
            stored_path(&project.path(), &upload).unwrap(),
            vec![b'a'; (MAX_UPLOAD_BYTES + 1) as usize],
        )
        .unwrap();

        let err = search_ai_upload(project.path(), upload.id.clone(), "x".into(), None, None)
            .unwrap_err();
        assert!(err.contains("超过参考文件上限"), "{err}");
        let error = read_ai_upload(project.path(), upload.id, None, None, None).unwrap_err();
        assert!(error.contains("超过参考文件上限"), "{error}");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_stored_files() {
        use std::os::unix::fs::symlink;

        let project = TempProject::new("symlink");
        let source = project.write_source("notes.txt", b"safe");
        let upload = import_ai_upload(project.path(), source).unwrap();
        let stored = stored_path(&project.path(), &upload).unwrap();
        fs::remove_file(&stored).unwrap();
        let secret = project.write_source("secret.txt", b"outside secret");
        symlink(secret, stored).unwrap();

        let error = read_ai_upload(project.path(), upload.id, None, None, None).unwrap_err();
        assert!(error.contains("符号链接"), "{error}");
    }
}
