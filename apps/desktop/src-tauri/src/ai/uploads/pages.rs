//! Sparse UTF-8 page checkpoints. Only offsets, never attachment text, survive a read.
use std::collections::VecDeque;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use super::MAX_READ_CHARS;

const STRIDE: usize = 64 * 1024;
// One checkpoint interval, one worst-case UTF-8 page, and lookahead for the next cursor.
const WINDOW: usize = STRIDE + 4 * (MAX_READ_CHARS + 4);
const MAX_ENTRIES: usize = 50;

#[derive(Clone, Copy)]
struct Checkpoint {
    byte: usize,
    line: usize,
    column: usize,
}

pub(super) struct Index {
    points: Vec<Checkpoint>,
    pub(super) lines: usize,
}

impl Index {
    pub(super) fn build(text: &str) -> Self {
        let mut points = Vec::new();
        let (mut line, mut column, mut next) = (1, 0, 0);
        for (byte, ch) in text.char_indices() {
            if byte >= next {
                points.push(Checkpoint { byte, line, column });
                next = byte + STRIDE;
            }
            if ch == '\n' {
                line += 1;
                column = 0;
            } else {
                column += 1;
            }
        }
        Self {
            points,
            lines: line - usize::from(column == 0),
        }
    }
}

#[derive(Clone, PartialEq)]
struct Version {
    path: PathBuf,
    size: u64,
    modified: SystemTime,
}

fn version(path: &Path) -> std::io::Result<Version> {
    let metadata = path.metadata()?;
    Ok(Version {
        path: path.to_owned(),
        size: metadata.len(),
        modified: metadata.modified()?,
    })
}

static CACHE: Mutex<VecDeque<(Version, Arc<Index>)>> = Mutex::new(VecDeque::new());

fn remember(key: Version, index: Arc<Index>) {
    if let Ok(mut entries) = CACHE.lock() {
        entries.retain(|(old, _)| old.path != key.path);
        if entries.len() >= MAX_ENTRIES {
            entries.pop_front();
        }
        entries.push_back((key, index));
    }
}

pub(super) fn prime(path: &Path, size: u64, index: Index) {
    if let Ok(key) = version(path) {
        if key.size == size {
            remember(key, Arc::new(index));
        }
    }
}

pub(super) fn visit_page(
    path: &Path,
    size: u64,
    start: usize,
    column: usize,
    mut visit: impl FnMut(usize, &str, usize) -> bool,
) -> Result<usize, String> {
    let changed = "参考文件在读取期间发生变化，请重试或重新上传。";
    let io_error = |error| format!("读取参考文件失败：{error}");
    let key = version(path).map_err(io_error)?;
    if key.size != size {
        return Err(changed.into());
    }
    let mut file = File::open(path).map_err(io_error)?;
    let cached = CACHE.lock().ok().and_then(|entries| {
        entries
            .iter()
            .find(|(old, _)| *old == key)
            .map(|(_, index)| Arc::clone(index))
    });
    let index = if let Some(index) = cached {
        index
    } else {
        let mut text = String::new();
        (&mut file)
            .take(size + 1)
            .read_to_string(&mut text)
            .map_err(io_error)?;
        if text.len() as u64 != size || version(path).map_err(io_error)? != key {
            return Err(changed.into());
        }
        let index = Arc::new(Index::build(&text));
        remember(key.clone(), Arc::clone(&index));
        index
    };
    if start <= index.lines {
        let end = index
            .points
            .partition_point(|point| (point.line, point.column) <= (start, column));
        let point = index.points[..end].last().ok_or(changed)?;
        file.seek(SeekFrom::Start(point.byte as u64))
            .map_err(io_error)?;
        let mut bytes = Vec::new();
        file.take(WINDOW as u64)
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        let text = match std::str::from_utf8(&bytes) {
            Ok(text) => text,
            Err(error) if error.error_len().is_none() && bytes.len() == WINDOW => {
                std::str::from_utf8(&bytes[..error.valid_up_to()]).map_err(|_| changed)?
            }
            Err(_) => return Err(changed.into()),
        };
        for (offset, line) in text.lines().enumerate() {
            let number = point.line + offset;
            if number >= start && !visit(number, line, if offset == 0 { point.column } else { 0 }) {
                break;
            }
        }
    }
    if version(path).map_err(io_error)? != key {
        return Err(changed.into());
    }
    Ok(index.lines)
}
