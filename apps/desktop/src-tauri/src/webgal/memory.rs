use super::project::{read_project_memory_locked, save_project_memory_locked, ProjectMemory};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MemoryCategory {
    World,
    Character,
    Plot,
    Style,
    Preference,
    Constraint,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MemorySource {
    User,
    Agent,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEntry {
    pub id: String,
    pub category: MemoryCategory,
    pub content: String,
    pub enabled: bool,
    pub source: MemorySource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_ref: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MemoryPatch {
    pub category: Option<MemoryCategory>,
    pub content: Option<String>,
    pub enabled: Option<bool>,
}

fn migrate(memory: &mut ProjectMemory) {
    if memory.entries.is_some() {
        return;
    }
    memory.entries = Some(
        [
            ("worldSetting", MemoryCategory::World, &memory.world_setting),
            ("writingStyle", MemoryCategory::Style, &memory.writing_style),
            (
                "userPreferences",
                MemoryCategory::Preference,
                &memory.user_preferences,
            ),
        ]
        .into_iter()
        .filter(|(_, _, content)| !content.trim().is_empty())
        .map(|(field, category, content)| MemoryEntry {
            id: format!("legacy-{field}"),
            category,
            content: content.clone(),
            enabled: true,
            source: MemorySource::User,
            origin_ref: None,
            created_at: memory.updated_at.clone(),
            updated_at: memory.updated_at.clone(),
        })
        .collect(),
    );
}

fn next_revision(memory: &ProjectMemory) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    now.max(memory.updated_at.parse::<u128>().unwrap_or(0) + 1)
        .to_string()
}

fn split_memory_chunks(text: &str, max_chars: usize) -> Vec<String> {
    let mut chunks = Vec::new();
    let mut current = String::new();
    for paragraph in text
        .split("\n\n")
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if !current.is_empty()
            && current.chars().count() + 2 + paragraph.chars().count() <= max_chars
        {
            current.push_str("\n\n");
            current.push_str(paragraph);
            continue;
        }
        if !current.is_empty() {
            chunks.push(std::mem::take(&mut current));
        }
        let mut remaining = paragraph;
        while !remaining.is_empty() {
            let take = remaining.chars().count().min(max_chars);
            let part: String = remaining.chars().take(take).collect();
            remaining = &remaining[part.len()..];
            if remaining.is_empty() {
                current = part;
            } else {
                chunks.push(part);
            }
            if current.chars().count() == max_chars {
                chunks.push(std::mem::take(&mut current));
            }
        }
    }
    if !current.is_empty() {
        chunks.push(current);
    }
    chunks
}

/// Build the serialized project memory update produced by a Flow Memory step.
/// The caller owns the surrounding project lock and transaction.
pub(crate) fn flow_memory_bytes_locked(
    project_path: &str,
    run_id: &str,
    worldbook: &str,
    glossary: &std::collections::BTreeMap<String, String>,
) -> Result<Vec<u8>, String> {
    let mut memory = read_project_memory_locked(project_path)?.unwrap_or(ProjectMemory {
        world_setting: String::new(),
        writing_style: String::new(),
        user_preferences: String::new(),
        updated_at: String::new(),
        entries: None,
    });
    migrate(&mut memory);
    let revision = next_revision(&memory);
    let mut desired = Vec::new();
    for (index, chunk) in split_memory_chunks(worldbook, 1200).into_iter().enumerate() {
        desired.push((
            format!("flow:{run_id}:worldbook:{index}"),
            MemoryCategory::World,
            chunk,
        ));
    }
    let glossary_text = glossary
        .iter()
        .map(|(term, definition)| format!("{term}：{definition}"))
        .collect::<Vec<_>>()
        .join("\n");
    for (index, chunk) in split_memory_chunks(&glossary_text, 1200)
        .into_iter()
        .enumerate()
    {
        desired.push((
            format!("flow:{run_id}:glossary:{index}"),
            MemoryCategory::World,
            chunk,
        ));
    }

    let entries = memory
        .entries
        .as_mut()
        .expect("memory migration creates entries");
    let run_prefix = format!("flow:{run_id}:");
    let mut desired_origins = std::collections::HashSet::new();
    for (origin_ref, category, content) in desired {
        desired_origins.insert(origin_ref.clone());
        if let Some(entry) = entries
            .iter_mut()
            .find(|entry| entry.origin_ref.as_deref() == Some(origin_ref.as_str()))
        {
            if entry.source == MemorySource::Agent {
                if entry.category != category || entry.content != content {
                    entry.category = category;
                    entry.content = content;
                    entry.updated_at = revision.clone();
                }
            }
            continue;
        }
        entries.push(MemoryEntry {
            id: format!("memory-{revision}-{}", entries.len()),
            category,
            content,
            enabled: true,
            source: MemorySource::Agent,
            origin_ref: Some(origin_ref),
            created_at: revision.clone(),
            updated_at: revision.clone(),
        });
    }
    entries.retain(|entry| {
        if entry.source != MemorySource::Agent {
            return true;
        }
        match entry.origin_ref.as_deref() {
            Some(origin) if origin.starts_with("flow:") => {
                origin.starts_with(&run_prefix) && desired_origins.contains(origin)
            }
            _ => true,
        }
    });
    let summary = |category| {
        entries
            .iter()
            .filter(|entry| entry.enabled && entry.category == category)
            .map(|entry| entry.content.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    };
    memory.world_setting = summary(MemoryCategory::World);
    memory.writing_style = summary(MemoryCategory::Style);
    memory.user_preferences = summary(MemoryCategory::Preference);
    memory.updated_at = revision;
    serde_json::to_vec_pretty(&memory)
        .map_err(|error| format!("Failed to serialize ai-memory.json: {error}"))
}

fn content(value: String) -> Result<String, String> {
    let value = value.trim().to_string();
    if value.is_empty() || value.chars().count() > 4000 {
        return Err("记忆内容须为 1 到 4000 个字符。".into());
    }
    Ok(value)
}

fn check_revision(entry: &MemoryEntry, expected: Option<&str>) -> Result<(), String> {
    if expected.is_some_and(|revision| revision != entry.updated_at) {
        return Err("这条记忆已被修改，请刷新后重试。".into());
    }
    Ok(())
}

fn mutate(
    project_path: &str,
    operation: impl FnOnce(&mut Vec<MemoryEntry>, &str) -> Result<(), String>,
) -> Result<ProjectMemory, String> {
    crate::project_lock::with_project_lock(Path::new(project_path), || {
        let mut memory = read_project_memory_locked(project_path)?.unwrap_or(ProjectMemory {
            world_setting: String::new(),
            writing_style: String::new(),
            user_preferences: String::new(),
            updated_at: String::new(),
            entries: None,
        });
        migrate(&mut memory);
        let revision = next_revision(&memory);
        let entries = memory.entries.as_mut().unwrap();
        operation(entries, &revision)?;
        // Keep legacy readers working without resurrecting deleted/disabled entries.
        let summary = |category| {
            entries
                .iter()
                .filter(|entry| entry.enabled && entry.category == category)
                .map(|entry| entry.content.as_str())
                .collect::<Vec<_>>()
                .join("\n")
        };
        memory.world_setting = summary(MemoryCategory::World);
        memory.writing_style = summary(MemoryCategory::Style);
        memory.user_preferences = summary(MemoryCategory::Preference);
        memory.updated_at = revision;
        save_project_memory_locked(project_path, memory.clone())?;
        Ok(memory)
    })
}

#[tauri::command]
pub fn add_project_memory_entry(
    project_path: String,
    category: MemoryCategory,
    content: String,
    source: MemorySource,
) -> Result<ProjectMemory, String> {
    let content = self::content(content)?;
    mutate(&project_path, |entries, revision| {
        if entries
            .iter()
            .any(|entry| entry.category == category && entry.content == content)
        {
            return Ok(());
        }
        entries.push(MemoryEntry {
            id: format!("memory-{revision}"),
            category,
            content,
            enabled: true,
            source,
            origin_ref: None,
            created_at: revision.into(),
            updated_at: revision.into(),
        });
        Ok(())
    })
}

#[tauri::command]
pub fn update_project_memory_entry(
    project_path: String,
    id: String,
    patch: MemoryPatch,
    source: MemorySource,
    expected_updated_at: Option<String>,
) -> Result<ProjectMemory, String> {
    let content = patch.content.clone().map(self::content).transpose()?;
    if content.is_none() && patch.category.is_none() && patch.enabled.is_none() {
        return Err("没有提供要更新的记忆字段。".into());
    }
    mutate(&project_path, |entries, revision| {
        let entry = entries
            .iter_mut()
            .find(|entry| entry.id == id)
            .ok_or("这条记忆已不存在，请刷新后重试。")?;
        check_revision(entry, expected_updated_at.as_deref())?;
        if let Some(content) = content {
            entry.content = content;
        }
        if let Some(category) = patch.category {
            entry.category = category;
        }
        if patch.content.is_some() || patch.category.is_some() {
            entry.origin_ref = None;
        }
        if let Some(enabled) = patch.enabled {
            entry.enabled = enabled;
        }
        entry.source = source;
        entry.updated_at = revision.into();
        Ok(())
    })
}

#[tauri::command]
pub fn delete_project_memory_entry(
    project_path: String,
    id: String,
    expected_updated_at: Option<String>,
) -> Result<ProjectMemory, String> {
    mutate(&project_path, |entries, _| {
        let entry = entries
            .iter()
            .find(|entry| entry.id == id)
            .ok_or("这条记忆已不存在，请刷新后重试。")?;
        check_revision(entry, expected_updated_at.as_deref())?;
        entries.retain(|entry| entry.id != id);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::super::project::{read_project_memory, save_project_memory};
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn project() -> String {
        static NEXT_PROJECT_ID: AtomicU64 = AtomicU64::new(0);
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let sequence = NEXT_PROJECT_ID.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "ollaic_memory_{}_{nonce}_{sequence}",
            std::process::id()
        ));
        std::fs::create_dir_all(root.join("game")).unwrap();
        root.to_string_lossy().into_owned()
    }

    fn patch(content: Option<&str>, enabled: Option<bool>) -> MemoryPatch {
        MemoryPatch {
            category: None,
            content: content.map(str::to_string),
            enabled,
        }
    }

    #[test]
    fn migrates_legacy_without_losing_fields_and_keeps_deletions_after_reload() {
        let root = project();
        let old: ProjectMemory = serde_json::from_value(serde_json::json!({
            "worldSetting": "校园", "writingStyle": "简洁", "userPreferences": "",
            "updatedAt": "2026-01-01T00:00:00Z"
        }))
        .unwrap();
        save_project_memory(root.clone(), old).unwrap();
        assert!(read_project_memory(root.clone())
            .unwrap()
            .unwrap()
            .entries
            .is_none());
        let memory = add_project_memory_entry(
            root.clone(),
            MemoryCategory::Plot,
            "主角刚转学".into(),
            MemorySource::Agent,
        )
        .unwrap();
        let entries = memory.entries.unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].id, "legacy-worldSetting");
        assert_eq!(memory.world_setting, "校园");
        assert_eq!(memory.writing_style, "简洁");
        for entry in entries {
            delete_project_memory_entry(root.clone(), entry.id, Some(entry.updated_at)).unwrap();
        }
        let memory = read_project_memory(root).unwrap().unwrap();
        assert!(memory.entries.unwrap().is_empty());
        assert!(memory.world_setting.is_empty());
        assert!(memory.writing_style.is_empty());
    }

    #[test]
    fn updating_one_entry_preserves_other_entries_and_rejects_stale_writes() {
        let root = project();
        let memory = add_project_memory_entry(
            root.clone(),
            MemoryCategory::World,
            "校园".into(),
            MemorySource::User,
        )
        .unwrap();
        let original = memory.entries.unwrap().remove(0);
        add_project_memory_entry(
            root.clone(),
            MemoryCategory::Preference,
            "慢节奏".into(),
            MemorySource::User,
        )
        .unwrap();
        let next = update_project_memory_entry(
            root.clone(),
            original.id.clone(),
            patch(Some("海边校园"), None),
            MemorySource::Agent,
            Some(original.updated_at.clone()),
        )
        .unwrap();
        assert_eq!(next.entries.as_ref().unwrap().len(), 2);
        assert_eq!(next.user_preferences, "慢节奏");
        assert_eq!(next.world_setting, "海边校园");
        assert_eq!(
            next.entries.as_ref().unwrap()[0].source,
            MemorySource::Agent
        );
        assert!(update_project_memory_entry(
            root.clone(),
            original.id.clone(),
            patch(Some("过期修改"), None),
            MemorySource::User,
            Some(original.updated_at.clone())
        )
        .is_err());
        assert!(
            delete_project_memory_entry(root.clone(), original.id, Some(original.updated_at))
                .is_err()
        );
        let stored = read_project_memory(root).unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(stored).unwrap(),
            serde_json::to_value(next).unwrap()
        );
    }

    #[test]
    fn duplicate_add_does_not_reenable_disabled_memory() {
        let root = project();
        let memory = add_project_memory_entry(
            root.clone(),
            MemoryCategory::Style,
            "简洁".into(),
            MemorySource::User,
        )
        .unwrap();
        let entry = memory.entries.unwrap().remove(0);
        update_project_memory_entry(
            root.clone(),
            entry.id,
            patch(None, Some(false)),
            MemorySource::User,
            Some(entry.updated_at),
        )
        .unwrap();
        let memory = add_project_memory_entry(
            root,
            MemoryCategory::Style,
            " 简洁 ".into(),
            MemorySource::Agent,
        )
        .unwrap();
        assert!(memory.writing_style.is_empty());
        let entries = memory.entries.unwrap();
        assert_eq!(entries.len(), 1);
        assert!(!entries[0].enabled);
        assert_eq!(entries[0].source, MemorySource::User);
    }

    #[test]
    fn flow_memory_writeback_is_idempotent_and_preserves_user_edits() {
        let root = project();
        let glossary = std::collections::BTreeMap::from([(
            "回声".to_string(),
            "会复制被遗忘的对白".to_string(),
        )]);
        let first =
            flow_memory_bytes_locked(&root, "run-1", "城市被异常回声改变。", &glossary).unwrap();
        std::fs::write(root.clone() + "/game/ai-memory.json", first).unwrap();
        let second =
            flow_memory_bytes_locked(&root, "run-1", "城市被异常回声改变。", &glossary).unwrap();
        std::fs::write(root.clone() + "/game/ai-memory.json", second).unwrap();
        let memory = read_project_memory(root.clone()).unwrap().unwrap();
        assert_eq!(memory.entries.as_ref().unwrap().len(), 2);
        let generated = memory.entries.as_ref().unwrap().first().unwrap().clone();
        update_project_memory_entry(
            root.clone(),
            generated.id.clone(),
            patch(Some("作者确认后的城市设定"), None),
            MemorySource::User,
            Some(generated.updated_at),
        )
        .unwrap();
        let third =
            flow_memory_bytes_locked(&root, "run-2", "全新的城市设定。", &glossary).unwrap();
        let updated: ProjectMemory = serde_json::from_slice(&third).unwrap();
        let entries = updated.entries.unwrap();
        assert!(entries
            .iter()
            .any(|entry| entry.content == "作者确认后的城市设定"));
        assert!(entries
            .iter()
            .any(|entry| entry.origin_ref.as_deref() == Some("flow:run-2:worldbook:0")));
        assert!(!entries
            .iter()
            .any(|entry| entry.origin_ref.as_deref() == Some("flow:run-1:worldbook:0")));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn concurrent_adds_are_merged_under_project_lock() {
        let root = project();
        let threads = (0..8)
            .map(|index| {
                let root = root.clone();
                std::thread::spawn(move || {
                    add_project_memory_entry(
                        root,
                        MemoryCategory::Plot,
                        format!("事实 {index}"),
                        MemorySource::Agent,
                    )
                    .unwrap()
                })
            })
            .collect::<Vec<_>>();
        for thread in threads {
            thread.join().unwrap();
        }
        let memory = read_project_memory(root).unwrap().unwrap();
        let entries = memory.entries.unwrap();
        assert_eq!(entries.len(), 8);
        let ids = entries
            .iter()
            .map(|entry| &entry.id)
            .collect::<std::collections::HashSet<_>>();
        assert_eq!(ids.len(), 8);
    }

    #[test]
    fn invalid_operations_leave_storage_unchanged() {
        let root = project();
        assert!(add_project_memory_entry(
            root.clone(),
            MemoryCategory::World,
            " ".into(),
            MemorySource::Agent
        )
        .is_err());
        assert!(add_project_memory_entry(
            root.clone(),
            MemoryCategory::World,
            "a".repeat(4001),
            MemorySource::Agent
        )
        .is_err());
        assert!(update_project_memory_entry(
            root.clone(),
            "missing".into(),
            patch(Some("内容"), None),
            MemorySource::Agent,
            None
        )
        .is_err());
        assert!(delete_project_memory_entry(root.clone(), "missing".into(), None).is_err());
        assert!(read_project_memory(root).unwrap().is_none());
    }
}
