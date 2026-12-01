use std::collections::{HashSet, VecDeque};
use std::path::Path;

use crate::agents::{AgentError, AgentOutput, AgentOutputPayload};
use crate::asset_queue::AssetTaskStatus;
use crate::pipeline::dsl::{StepExecutor, StepKind};
use crate::pipeline::recovery::PipelineError;
use crate::pipeline::state::{Clock, RunState, StepStatus};
use crate::story_plan::types::{AssetTaskPlan, SceneApprovalStatus};
use crate::story_plan::StoryPlan;

pub(crate) fn validate_output_contract(
    kind: StepKind,
    executor: &StepExecutor,
    out: &AgentOutput,
) -> Result<(), AgentError> {
    let valid = match (kind, executor, &out.payload) {
        (StepKind::Asset, StepExecutor::AssetQueue, AgentOutputPayload::AssetQueue(_)) => true,
        (_, StepExecutor::AssetQueue, _) => false,
        (StepKind::Plan, _, AgentOutputPayload::Synopsis(_)) => true,
        (StepKind::Memory, _, AgentOutputPayload::Memory { .. }) => true,
        (StepKind::Outline, _, AgentOutputPayload::Outline { .. }) => true,
        (StepKind::Character, _, AgentOutputPayload::Characters(_)) => true,
        (
            StepKind::Scene,
            _,
            AgentOutputPayload::SceneDrafts(_) | AgentOutputPayload::Scenes(_),
        ) => true,
        (StepKind::Asset, _, AgentOutputPayload::AssetPlan(_)) => true,
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err(AgentError(format!(
            "step kind '{}' cannot commit '{}' output from executor {:?}",
            kind.as_str(),
            output_kind(&out.payload),
            executor
        )))
    }
}

fn output_kind(payload: &AgentOutputPayload) -> &'static str {
    match payload {
        AgentOutputPayload::Synopsis(_) => "synopsis",
        AgentOutputPayload::Memory { .. } => "memory",
        AgentOutputPayload::Outline { .. } => "outline",
        AgentOutputPayload::Characters(_) => "characters",
        AgentOutputPayload::SceneDrafts(_) => "sceneDrafts",
        AgentOutputPayload::AssetPlan(_) => "assetPlan",
        AgentOutputPayload::Scenes(_) => "scenes",
        AgentOutputPayload::AssetQueue(_) => "assetQueue",
    }
}

pub(crate) fn apply_scoped_output(
    plan: &mut StoryPlan,
    out: &AgentOutput,
    scope: &crate::pipeline::dsl::FlowScope,
) {
    let crate::pipeline::dsl::FlowScope::Scene { scene_id } = scope else {
        apply_output(plan, out);
        return;
    };
    let mut affected = HashSet::from([scene_id.clone()]);
    let mut pending = vec![scene_id.clone()];
    while let Some(id) = pending.pop() {
        for edge in plan.branches.edges.iter().filter(|edge| edge.from == id) {
            if affected.insert(edge.to.clone()) {
                pending.push(edge.to.clone());
            }
        }
    }
    let preserved: Vec<_> = plan
        .scene_plans
        .iter()
        .filter(|scene| !affected.contains(&scene.id))
        .map(|scene| {
            (
                scene.id.clone(),
                scene.approval_status,
                scene.rolling_summary.clone(),
            )
        })
        .collect();
    apply_output(plan, out);
    for (id, status, summary) in preserved {
        if let Some(scene) = plan.scene_plans.iter_mut().find(|scene| scene.id == id) {
            scene.approval_status = status;
            scene.rolling_summary = summary;
        }
    }
}

pub(crate) fn apply_output(plan: &mut StoryPlan, out: &AgentOutput) {
    match &out.payload {
        AgentOutputPayload::Synopsis(synopsis) => {
            plan.synopsis = synopsis.clone();
            if plan.visual_style.style_prompt.trim().is_empty() {
                plan.visual_style.style_prompt =
                    "日系二次元视觉小说赛璐璐与清透厚涂结合画风，线条干净利落，五官精致统一"
                        .to_string();
            }
            if plan.visual_style.palette_and_lighting.trim().is_empty() {
                plan.visual_style.palette_and_lighting =
                    "电影感柔和冷暖对比光影，色调清澈且富有叙事氛围".to_string();
            }
            if plan.visual_style.negative_prompt.trim().is_empty() {
                plan.visual_style.negative_prompt =
                    "多人同框, 杂乱背景, 水印, 文字, 肢体畸形, 手指残缺, 头顶裁切, 画风突变"
                        .to_string();
            }
            plan.memory = Default::default();
            clear_after_memory(plan);
        }
        AgentOutputPayload::Memory {
            worldbook,
            glossary,
        } => {
            plan.memory.worldbook = worldbook.clone();
            plan.memory.glossary = glossary.clone();
            clear_after_memory(plan);
        }
        AgentOutputPayload::Outline {
            chapters,
            scene_plans,
            branches,
            variables,
        } => {
            plan.chapters = chapters.clone();
            plan.scene_plans = scene_plans.clone();
            plan.branches = branches.clone();
            plan.variables = variables.clone();
            plan.characters.clear();
            plan.scene_drafts.clear();
            plan.asset_plan.clear();
            plan.scenes.clear();
        }
        AgentOutputPayload::Characters(characters) => {
            reconcile_scene_casts(&mut plan.scene_plans, characters);
            plan.characters = characters.clone();
            plan.scene_drafts.clear();
            plan.asset_plan.clear();
            plan.scenes.clear();
        }
        AgentOutputPayload::SceneDrafts(drafts) => {
            let changed: HashSet<String> = drafts
                .iter()
                .filter(|draft| {
                    plan.scene_drafts
                        .iter()
                        .find(|existing| existing.scene_id == draft.scene_id)
                        != Some(*draft)
                })
                .map(|draft| draft.scene_id.clone())
                .collect();
            invalidate_scene_dependents(plan, &changed);
            merge_scene_casts_from_drafts(&mut plan.scene_plans, drafts);
            upsert_by_key(&mut plan.scene_drafts, drafts, |draft| &draft.scene_id);
            for scene in &mut plan.scene_plans {
                if changed.contains(&scene.id) && !plan.scenes.contains(&scene.file) {
                    scene.approval_status = SceneApprovalStatus::Drafted;
                }
            }
        }
        AgentOutputPayload::AssetPlan(asset_plan) => {
            let mut changed = HashSet::new();
            for task in asset_plan {
                let previous = plan
                    .asset_plan
                    .iter()
                    .find(|existing| existing.id == task.id);
                if !previous
                    .is_some_and(|previous| equivalent_asset_requirement(plan, previous, task))
                {
                    changed.extend(asset_scene_ids(plan, task));
                    if let Some(previous) = previous {
                        changed.extend(asset_scene_ids(plan, previous));
                    }
                }
            }
            invalidate_scene_dependents(plan, &changed);
            for task in asset_plan {
                if let Some(index) = plan.asset_plan.iter().position(|item| item.id == task.id) {
                    if !equivalent_asset_requirement(plan, &plan.asset_plan[index], task) {
                        plan.asset_plan[index] = task.clone();
                    }
                } else {
                    plan.asset_plan.push(task.clone());
                }
            }
            plan_figure_sprites(&mut plan.characters, asset_plan);
        }
        AgentOutputPayload::Scenes(scenes) => {
            let changed: HashSet<String> = plan
                .scene_plans
                .iter()
                .filter(|scene| scenes.iter().any(|output| output.name == scene.file))
                .map(|scene| scene.id.clone())
                .collect();
            invalidate_scene_dependents(plan, &changed);
            for output in scenes {
                if !plan.scenes.contains(&output.name) {
                    plan.scenes.push(output.name.clone());
                }
                if let Some(scene) = plan
                    .scene_plans
                    .iter_mut()
                    .find(|scene| scene.file == output.name)
                {
                    scene.approval_status = SceneApprovalStatus::Drafted;
                    scene.rolling_summary = plan
                        .scene_drafts
                        .iter()
                        .find(|draft| draft.scene_id == scene.id)
                        .and_then(|draft| draft.beats.last())
                        .map(|beat| beat.text.clone());
                }
            }
        }
        AgentOutputPayload::AssetQueue(_) => {}
    }
}

fn equivalent_asset_requirement(
    plan: &StoryPlan,
    left: &AssetTaskPlan,
    right: &AssetTaskPlan,
) -> bool {
    fn ratio(task: &AssetTaskPlan) -> &str {
        task.aspect_ratio
            .as_deref()
            .unwrap_or(match task.kind.as_str() {
                "figure" => "3:4",
                "background" => "16:9",
                _ => "",
            })
    }
    left.id == right.id
        && left.kind == right.kind
        && left.target_stem == right.target_stem
        && left.prompt == right.prompt
        && left.character_ref == right.character_ref
        && left.emotion == right.emotion
        && left.reference_image == right.reference_image
        && ratio(left) == ratio(right)
        && (left.kind == "figure"
            || left.scene_ref == right.scene_ref
            || (left.kind == "background"
                && plan.scene_plans.iter().any(|source| {
                    Some(&source.id) == left.scene_ref.as_ref()
                        && plan.scene_plans.iter().any(|target| {
                            Some(&target.id) == right.scene_ref.as_ref()
                                && crate::agents::asset_planner::shares_background(source, target)
                        })
                })))
}

fn upsert_by_key<T: Clone, F: Fn(&T) -> &String>(existing: &mut Vec<T>, updates: &[T], key: F) {
    for update in updates {
        if let Some(slot) = existing.iter_mut().find(|item| key(item) == key(update)) {
            *slot = update.clone();
        } else {
            existing.push(update.clone());
        }
    }
}

/// Keep authored content intact while invalidating only reachable production artifacts.
fn invalidate_scene_dependents(plan: &mut StoryPlan, changed: &HashSet<String>) {
    let mut affected = changed.clone();
    let mut pending: VecDeque<String> = changed.iter().cloned().collect();
    while let Some(scene) = pending.pop_front() {
        for edge in plan.branches.edges.iter().filter(|edge| edge.from == scene) {
            if affected.insert(edge.to.clone()) {
                pending.push_back(edge.to.clone());
            }
        }
    }
    for scene in &mut plan.scene_plans {
        if affected.contains(&scene.id)
            && (scene.approval_status != SceneApprovalStatus::Pending
                || plan.scenes.contains(&scene.file)
                || plan
                    .scene_drafts
                    .iter()
                    .any(|draft| draft.scene_id == scene.id))
        {
            scene.approval_status = SceneApprovalStatus::Stale;
            scene.rolling_summary = None;
        }
    }
}

fn asset_scene_ids(plan: &StoryPlan, task: &AssetTaskPlan) -> HashSet<String> {
    plan.scene_plans
        .iter()
        .filter(|scene| {
            if task.scene_ref.as_deref() == Some(scene.id.as_str()) {
                return true;
            }
            match task.kind.as_str() {
                "background" => task.scene_ref.as_ref().is_some_and(|source_id| {
                    plan.scene_plans.iter().any(|source| {
                        &source.id == source_id
                            && crate::agents::asset_planner::shares_background(scene, source)
                    })
                }),
                "figure" => plan
                    .scene_drafts
                    .iter()
                    .filter(|draft| draft.scene_id == scene.id)
                    .flat_map(|draft| &draft.beats)
                    .flat_map(|beat| &beat.figure_cues)
                    .any(|cue| {
                        cue.action == crate::story_plan::FigureCueAction::Show
                            && task.character_ref.as_deref() == Some(cue.character_id.as_str())
                            && task.emotion.as_deref() == Some(cue.emotion.as_str())
                    }),
                "bgm" | "sfx" => task.scene_ref.is_none(),
                _ => false,
            }
        })
        .map(|scene| scene.id.clone())
        .collect()
}

fn clear_after_memory(plan: &mut StoryPlan) {
    plan.chapters.clear();
    plan.characters.clear();
    plan.scene_plans.clear();
    plan.branches = Default::default();
    plan.scene_drafts.clear();
    plan.asset_plan.clear();
    plan.scenes.clear();
}

fn plan_figure_sprites(
    characters: &mut [crate::characters::types::Character],
    asset_plan: &[crate::story_plan::AssetTaskPlan],
) {
    for task in asset_plan.iter().filter(|task| task.kind == "figure") {
        let (Some(character_ref), Some(emotion)) =
            (task.character_ref.as_deref(), task.emotion.as_deref())
        else {
            continue;
        };
        let Some(character) = characters
            .iter_mut()
            .find(|character| character.id == character_ref || character.name == character_ref)
        else {
            continue;
        };
        if let Some(sprite) = character
            .sprites
            .iter_mut()
            .find(|sprite| sprite.emotion.eq_ignore_ascii_case(emotion))
        {
            if sprite.prompt.as_deref().is_none_or(str::is_empty) {
                sprite.prompt = Some(task.prompt.clone());
            }
        } else {
            character
                .sprites
                .push(crate::characters::types::CharacterSprite {
                    emotion: emotion.to_string(),
                    file: String::new(),
                    prompt: Some(task.prompt.clone()),
                });
        }
    }
}

pub(crate) fn apply_canonical_characters(
    plan: &mut StoryPlan,
    characters: Vec<crate::characters::types::Character>,
    preserve_scene_cast: bool,
) {
    if !preserve_scene_cast {
        let ids: HashSet<&str> = characters
            .iter()
            .map(|character| character.id.as_str())
            .collect();
        for scene in &mut plan.scene_plans {
            scene.character_ids.retain(|id| ids.contains(id.as_str()));
        }
    }
    plan.characters = characters;
}

pub(crate) fn reconcile_scene_casts(
    scenes: &mut [crate::story_plan::ScenePlan],
    characters: &[crate::characters::types::Character],
) {
    for scene in scenes {
        let mut seen = HashSet::new();
        scene.character_ids = scene
            .character_ids
            .iter()
            .filter_map(|reference| {
                characters
                    .iter()
                    .find(|character| {
                        matches_character_reference(reference, &character.id)
                            || matches_character_reference(reference, &character.name)
                            || character
                                .aliases
                                .iter()
                                .any(|alias| matches_character_reference(reference, alias))
                    })
                    .map(|character| character.id.clone())
            })
            .filter(|character| seen.insert(character.clone()))
            .collect();
    }
}

fn matches_character_reference(reference: &str, candidate: &str) -> bool {
    reference == candidate || reference.eq_ignore_ascii_case(candidate)
}

fn merge_scene_casts_from_drafts(
    scenes: &mut [crate::story_plan::ScenePlan],
    drafts: &[crate::story_plan::SceneDraft],
) {
    for scene in scenes {
        let Some(draft) = drafts.iter().find(|draft| draft.scene_id == scene.id) else {
            continue;
        };
        for character_id in draft
            .beats
            .iter()
            .flat_map(|beat| &beat.figure_cues)
            .map(|cue| &cue.character_id)
        {
            if !scene.character_ids.contains(character_id) {
                scene.character_ids.push(character_id.clone());
            }
        }
    }
}

fn sync_scene_header(source: &str, chapter: &str, outline: &str) -> String {
    let (bom, source) = source
        .strip_prefix('\u{feff}')
        .map_or(("", source), |text| ("\u{feff}", text));
    let line_ending = match source.split_once('\n') {
        Some((line, _)) if line.ends_with('\r') => "\r\n",
        _ => "\n",
    };
    let mut output = String::with_capacity(source.len());
    output.push_str(bom);
    for (key, value) in [("章节", chapter), ("大纲", outline)] {
        let value = value
            .split(['\r', '\n'])
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        if !value.is_empty() {
            output.push_str(&format!("; {key}: {value}{line_ending}"));
        }
    }

    let mut header_len = 0;
    for line in source.split_inclusive('\n') {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            header_len += line.len();
            output.push_str(line);
            continue;
        }
        let Some(comment) = trimmed.strip_prefix(';') else {
            break;
        };
        header_len += line.len();
        let key = comment
            .trim_start_matches(';')
            .split_once(':')
            .map(|(key, _)| key.trim().to_ascii_lowercase());
        if !matches!(
            key.as_deref(),
            Some("章节" | "chapter" | "大纲" | "outline" | "描述" | "desc" | "ollaic agent scene")
        ) {
            output.push_str(line);
        }
    }
    output.push_str(&source[header_len..]);
    output
}

pub(crate) struct OutputTransaction {
    backups: Vec<(std::path::PathBuf, Option<Vec<u8>>)>,
}

impl OutputTransaction {
    #[cfg(test)]
    pub(crate) fn apply(
        project_path: &Path,
        out: &AgentOutput,
        plan: &StoryPlan,
    ) -> Result<Self, AgentError> {
        crate::project_lock::with_project_lock(project_path, || {
            Self::apply_locked(project_path, out, plan, "test-run")
        })
    }

    fn apply_locked(
        project_path: &Path,
        out: &AgentOutput,
        plan: &StoryPlan,
        run_id: &str,
    ) -> Result<Self, AgentError> {
        let mut writes: Vec<(std::path::PathBuf, Vec<u8>)> = Vec::new();
        if let AgentOutputPayload::Memory {
            worldbook,
            glossary,
        } = &out.payload
        {
            let bytes = crate::webgal::memory::flow_memory_bytes_locked(
                &project_path.to_string_lossy(),
                run_id,
                worldbook,
                glossary,
            )
            .map_err(AgentError)?;
            writes.push((project_path.join("game/ai-memory.json"), bytes));
        }
        if matches!(
            &out.payload,
            AgentOutputPayload::Characters(_) | AgentOutputPayload::AssetPlan(_)
        ) {
            let document = crate::characters::types::CharactersDocument {
                version: 1,
                characters: plan.characters.clone(),
            };
            let bytes = serde_json::to_vec_pretty(&document)
                .map_err(|error| AgentError(format!("failed to serialize characters: {error}")))?;
            writes.push((project_path.join("game/config/characters.json"), bytes));
        }
        if let AgentOutputPayload::Scenes(scenes) = &out.payload {
            for scene in scenes {
                let content = plan
                    .scene_plans
                    .iter()
                    .find(|planned| planned.file == scene.name)
                    .and_then(|planned| {
                        plan.chapters
                            .iter()
                            .find(|chapter| chapter.id == planned.chapter_id)
                            .map(|chapter| {
                                sync_scene_header(&scene.content, &chapter.title, &planned.summary)
                            })
                    })
                    .unwrap_or_else(|| scene.content.clone());
                writes.push((
                    project_path.join("game/scene").join(&scene.name),
                    content.into_bytes(),
                ));
            }
        }
        if matches!(&out.payload, AgentOutputPayload::Outline { .. }) {
            for scene in &plan.scene_plans {
                let path = project_path.join("game/scene").join(&scene.file);
                if !path.is_file() {
                    continue;
                }
                let source = std::fs::read_to_string(&path).map_err(|error| {
                    AgentError(format!(
                        "failed to read scene header '{}': {error}",
                        path.display()
                    ))
                })?;
                let Some(chapter) = plan
                    .chapters
                    .iter()
                    .find(|chapter| chapter.id == scene.chapter_id)
                else {
                    continue;
                };
                writes.push((
                    path,
                    sync_scene_header(&source, &chapter.title, &scene.summary).into_bytes(),
                ));
            }
        }
        crate::story_plan::validate(plan)
            .map_err(|error| AgentError(format!("failed to validate StoryPlan: {error}")))?;
        let plan_bytes = serde_json::to_vec_pretty(plan)
            .map_err(|error| AgentError(format!("failed to serialize StoryPlan: {error}")))?;
        writes.push((crate::story_plan::plan_path(project_path), plan_bytes));

        let mut transaction = Self {
            backups: Vec::new(),
        };
        for (path, bytes) in writes {
            let previous = match std::fs::read(&path) {
                Ok(content) => Some(content),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => {
                    let rollback = transaction.rollback_locked();
                    return Err(AgentError(format!(
                        "failed to snapshot output '{}': {}{}",
                        path.display(),
                        error,
                        rollback_suffix(rollback)
                    )));
                }
            };
            transaction.backups.push((path.clone(), previous));
            if let Some(parent) = path.parent() {
                if let Err(error) = std::fs::create_dir_all(parent) {
                    let rollback = transaction.rollback_locked();
                    return Err(AgentError(format!(
                        "failed to create output directory '{}': {}{}",
                        parent.display(),
                        error,
                        rollback_suffix(rollback)
                    )));
                }
            }
            if let Err(error) = crate::json_store::write_crash_safe(&path, &bytes) {
                let rollback = transaction.rollback_locked();
                return Err(AgentError(format!(
                    "failed to write output '{}': {}{}",
                    path.display(),
                    error,
                    rollback_suffix(rollback)
                )));
            }
        }
        Ok(transaction)
    }

    fn rollback_locked(&mut self) -> Result<(), String> {
        let mut errors = Vec::new();
        for (path, previous) in self.backups.iter().rev() {
            let result = match previous {
                Some(content) => crate::json_store::write_crash_safe(path, content)
                    .map_err(|error| error.to_string()),
                None if path.exists() => {
                    std::fs::remove_file(path).map_err(|error| error.to_string())
                }
                None => Ok(()),
            };
            if let Err(error) = result {
                errors.push(format!("{}: {}", path.display(), error));
            }
        }
        self.backups.clear();
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join(", "))
        }
    }

    pub(crate) fn commit(mut self) {
        self.backups.clear();
    }
}

pub(crate) struct CommittedStepOutput {
    pub(crate) run_id: String,
    pub(crate) output: Option<String>,
}

/// Commit under one project lock. Persisting the snapshot id before project
/// writes is the recovery record for a crash before the success state lands.
pub(crate) fn commit_step_output(
    project_path: &Path,
    state: &mut RunState,
    step_id: &str,
    out: &AgentOutput,
    plan: &StoryPlan,
    clock: &dyn Clock,
) -> Result<CommittedStepOutput, AgentError> {
    crate::project_lock::with_project_lock(project_path, || {
        let snapshot_id =
            create_rollback_snapshot_locked(project_path, &state.run_id, step_id, out)?;
        if let Some(snapshot_id) = snapshot_id.as_deref() {
            if let Some(attempt) = state
                .find_step_mut(step_id)
                .and_then(|step| step.history.last_mut())
            {
                attempt.rollback_snapshot = Some(snapshot_id.to_string());
            }
            state.updated_at = clock.now_ms();
            if let Err(error) = crate::pipeline::store::save_run_state(project_path, state) {
                if let Some(attempt) = state
                    .find_step_mut(step_id)
                    .and_then(|step| step.history.last_mut())
                {
                    attempt.rollback_snapshot = None;
                }
                let cleanup = crate::webgal::project::delete_project_snapshot_locked(
                    &project_path.to_string_lossy(),
                    snapshot_id,
                )
                .err()
                .map(|error| format!("; snapshot cleanup failed: {error}"))
                .unwrap_or_default();
                return Err(AgentError(format!(
                    "failed to persist rollback snapshot: {error}{cleanup}"
                )));
            }
        }

        let mut transaction =
            OutputTransaction::apply_locked(project_path, out, plan, &state.run_id)?;
        let running_state = state.clone();
        {
            let step = state.find_step_mut(step_id).expect("step exists");
            let finished_at = clock.now_ms();
            let output = serialize_output(out);
            step.status = StepStatus::Succeeded;
            step.finished_at = Some(finished_at);
            step.output = Some(output.clone());
            if let Some(attempt) = step.history.last_mut() {
                attempt.output = Some(output);
                attempt.finished_at = Some(finished_at);
                attempt.duration_ms = Some(finished_at.saturating_sub(attempt.started_at));
                attempt.diff = Some(describe_output(out));
                attempt.prompt_tokens = out.prompt_tokens;
                attempt.completion_tokens = out.completion_tokens;
                for warning in &out.warnings {
                    if !attempt.warnings.contains(warning) {
                        attempt.warnings.push(warning.clone());
                    }
                }
                attempt.downgrade = out.downgrade.clone();
            }
        }
        state.updated_at = clock.now_ms();
        if let Err(error) = crate::pipeline::store::save_run_state(project_path, state) {
            let rollback = transaction.rollback_locked();
            *state = running_state;
            return Err(AgentError(format!(
                "failed to persist step success: {error}{}",
                rollback_suffix(rollback)
            )));
        }
        transaction.commit();
        Ok(CommittedStepOutput {
            run_id: state.run_id.clone(),
            output: state
                .find_step(step_id)
                .expect("step exists")
                .output
                .clone(),
        })
    })
}

pub(crate) fn rollback_suffix(result: Result<(), String>) -> String {
    result
        .err()
        .map(|error| format!("; rollback failed: {error}"))
        .unwrap_or_default()
}

fn create_rollback_snapshot_locked(
    project_path: &Path,
    run_id: &str,
    step_id: &str,
    out: &AgentOutput,
) -> Result<Option<String>, AgentError> {
    if !matches!(
        &out.payload,
        AgentOutputPayload::Memory { .. }
            | AgentOutputPayload::Outline { .. }
            | AgentOutputPayload::Characters(_)
            | AgentOutputPayload::AssetPlan(_)
            | AgentOutputPayload::Scenes(_)
    ) {
        return Ok(None);
    }
    std::fs::create_dir_all(project_path.join("game"))
        .map_err(|error| AgentError(format!("failed to prepare project snapshot: {error}")))?;
    let project = project_path.to_string_lossy().to_string();
    crate::webgal::project::create_project_snapshot_locked(
        &project,
        Some(format!("Agent {run_id} {step_id}")),
        Some("auto".to_string()),
        Some("Automatic rollback point before an Agent Flow writes playable files".to_string()),
    )
    .map(|snapshot| Some(snapshot.id))
    .map_err(|error| AgentError(format!("failed to create rollback snapshot: {error}")))
}

pub(crate) fn restore_interrupted_outputs(
    project_path: &Path,
    state: &RunState,
) -> Result<(), PipelineError> {
    let project = project_path.to_string_lossy().to_string();
    crate::project_lock::with_project_lock(project_path, || {
        for snapshot_id in state
            .steps
            .iter()
            .filter(|step| step.status == StepStatus::Running)
            .filter_map(|step| step.history.last()?.rollback_snapshot.as_deref())
        {
            crate::webgal::project::restore_project_snapshot_locked(&project, snapshot_id)
                .map_err(|error| {
                    PipelineError::Recovery(format!(
                        "failed to restore rollback snapshot {snapshot_id}: {error}"
                    ))
                })?;
        }
        Ok(())
    })
}

pub(crate) fn serialize_output(out: &AgentOutput) -> String {
    let mut value = match &out.payload {
        AgentOutputPayload::Synopsis(value) => serde_json::json!({ "synopsis": value }),
        AgentOutputPayload::Memory {
            worldbook,
            glossary,
        } => serde_json::json!({
            "worldbook": worldbook.chars().take(500).collect::<String>(), "glossary": glossary
        }),
        AgentOutputPayload::Outline {
            chapters,
            scene_plans,
            branches,
            variables,
        } => serde_json::json!({
            "chapters": chapters, "scenePlans": scene_plans, "branches": branches, "variables": variables
        }),
        AgentOutputPayload::Characters(values) => serde_json::json!({
            "characters": values.iter().map(|value| serde_json::json!({"id": value.id, "name": value.name})).collect::<Vec<_>>()
        }),
        AgentOutputPayload::SceneDrafts(values) => serde_json::json!({
            "sceneDrafts": values.iter().map(|value| serde_json::json!({
                "sceneId": value.scene_id, "title": value.title, "beatCount": value.beats.len(),
                "excerpt": value.beats.first().map(|beat| &beat.text)
            })).collect::<Vec<_>>()
        }),
        AgentOutputPayload::AssetPlan(values) => serde_json::json!({ "assetPlan": values }),
        AgentOutputPayload::Scenes(values) => serde_json::json!({
            "scenes": values.iter().map(|value| serde_json::json!({
                "name": value.name, "contentRef": format!("game/scene/{}", value.name)
            })).collect::<Vec<_>>()
        }),
        AgentOutputPayload::AssetQueue(queue) => serde_json::json!({ "assetQueue": queue }),
    };
    if let Some(fields) = value.as_object_mut() {
        fields.insert("model".into(), serde_json::json!(out.model));
        fields.insert("promptTokens".into(), serde_json::json!(out.prompt_tokens));
        fields.insert(
            "completionTokens".into(),
            serde_json::json!(out.completion_tokens),
        );
        fields.insert("warnings".into(), serde_json::json!(out.warnings));
        fields.insert("downgrade".into(), serde_json::json!(out.downgrade));
    }
    serde_json::to_string(&value).unwrap_or_else(|_| "{}".to_string())
}

pub(crate) fn describe_output(out: &AgentOutput) -> String {
    let changed = match &out.payload {
        AgentOutputPayload::Synopsis(_) => "synopsis".to_string(),
        AgentOutputPayload::Memory { .. } => "memory".to_string(),
        AgentOutputPayload::Outline { chapters, .. } => format!("chapters:{}", chapters.len()),
        AgentOutputPayload::Characters(values) => format!("characters:{}", values.len()),
        AgentOutputPayload::SceneDrafts(values) => format!("sceneDrafts:{}", values.len()),
        AgentOutputPayload::AssetPlan(values) => format!("assetPlan:{}", values.len()),
        AgentOutputPayload::Scenes(values) => format!("sceneFiles:{}", values.len()),
        AgentOutputPayload::AssetQueue(queue) => format!(
            "assetQueue:{} succeeded",
            queue
                .tasks
                .iter()
                .filter(|task| task.status == AssetTaskStatus::Succeeded)
                .count()
        ),
    };
    format!("StoryPlan updated: {changed}")
}

#[cfg(test)]
#[path = "output_commit_tests.rs"]
mod tests;
