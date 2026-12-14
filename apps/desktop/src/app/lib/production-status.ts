/**
 * Truthful production status.
 *
 * A pipeline step that finished through a local template is not "done": it is a
 * downgraded sample the author still has to confirm. Likewise a run that has
 * processed every step has not necessarily produced a playable script or any
 * real asset. These helpers derive what actually exists so the UI never reports
 * a total that the project files do not back up.
 */

import type { RunStatus, StepStatus } from './pipeline-types';

export type TruthLevel =
  | 'pending'
  | 'running'
  | 'needsReview'
  | 'done'
  | 'failed'
  | 'skipped'
  | 'awaitingInput';

export interface StepTruthInput {
  status: StepStatus;
  output?: string | null;
  history?: readonly { downgrade?: string | null }[];
}

export interface StepTruth {
  level: TruthLevel;
  label: string;
}

const STEP_TRUTH_BY_STATUS: Record<Exclude<StepStatus, 'succeeded'>, StepTruth> = {
  pending: { level: 'pending', label: '待处理' },
  running: { level: 'running', label: '进行中' },
  failed: { level: 'failed', label: '失败' },
  skipped: { level: 'skipped', label: '已跳过' },
  awaitingInput: { level: 'awaitingInput', label: '等你确认' },
};

const RUN_LABELS: Record<RunStatus, string> = {
  idle: '未开始',
  running: '生产中',
  paused: '已暂停',
  completed: '已跑完',
  failed: '生产失败',
  cancelled: '已停止',
  timeout: '超时停止',
  persistenceFailed: '保存失败',
};

function readOutputDowngrade(output: string | null | undefined): string | null {
  if (!output) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;
  const downgrade = (parsed as { downgrade?: unknown }).downgrade;
  return typeof downgrade === 'string' && downgrade.length > 0 ? downgrade : null;
}

/** The downgrade code of a step, from its live output or from its last attempt. */
export function stepDowngrade(step: StepTruthInput): string | null {
  return (
    readOutputDowngrade(step.output) ??
    (step.history ?? []).reduce<string | null>(
      (found, attempt) => found ?? (attempt.downgrade ? attempt.downgrade : null),
      null,
    )
  );
}

export function stepTruth(step: StepTruthInput): StepTruth {
  if (step.status !== 'succeeded') return STEP_TRUTH_BY_STATUS[step.status];
  return stepDowngrade(step)
    ? { level: 'needsReview', label: '降级样例，需确认' }
    : { level: 'done', label: '已完成' };
}

/** How many finished steps of a run are downgraded samples. */
export function downgradedStepCount(steps: readonly StepTruthInput[]): number {
  return steps.filter((step) => stepTruth(step).level === 'needsReview').length;
}

export function runLabel(status: RunStatus, steps: readonly StepTruthInput[]): string {
  const label = RUN_LABELS[status];
  if (status !== 'completed') return label;
  const downgraded = downgradedStepCount(steps);
  return downgraded > 0 ? `${label} · 含 ${downgraded} 个降级样例` : label;
}

/** The slice of a story plan the status helpers read. */
export interface StoryStatusPlan {
  prompt?: string;
  scenes?: readonly string[];
  scenePlans?: readonly {
    id: string;
    file: string;
    title: string;
    isEnding?: boolean;
  }[];
  branches?: {
    entryScene: string;
    edges: readonly { from: string; to: string; choice?: string | null }[];
  };
  sceneDrafts?: readonly {
    sceneId: string;
    beats: readonly { speaker?: string | null; text: string }[];
  }[];
}

export interface ScriptCoverage {
  drafted: number;
  total: number;
  missingTitles: string[];
}

/** Scenes that have a script file on disk, against the scenes the plan asks for. */
export function scriptCoverage(plan: StoryStatusPlan): ScriptCoverage {
  const files = new Set(plan.scenes ?? []);
  const scenePlans = plan.scenePlans ?? [];
  const missingTitles = scenePlans
    .filter((scene) => !files.has(scene.file))
    .map((scene) => scene.title);
  return {
    drafted: scenePlans.length - missingTitles.length,
    total: scenePlans.length,
    missingTitles,
  };
}

export interface TextPlayability {
  playable: boolean;
  reason: string | null;
  missingScriptTitles: string[];
  reachableEndings: number;
}

/** Scenes the player can reach from the entry scene, in plan order. */
function reachableScenes(plan: StoryStatusPlan): {
  entryKnown: boolean;
  reachable: { id: string; file: string; title: string; isEnding?: boolean }[];
} {
  const scenePlans = plan.scenePlans ?? [];
  const branches = plan.branches ?? { entryScene: '', edges: [] };
  if (!scenePlans.some((scene) => scene.id === branches.entryScene)) {
    return { entryKnown: false, reachable: [] };
  }
  const visited = new Set<string>([branches.entryScene]);
  const queue = [branches.entryScene];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const edge of branches.edges) {
      if (edge.from !== current || visited.has(edge.to)) continue;
      visited.add(edge.to);
      queue.push(edge.to);
    }
  }
  return { entryKnown: true, reachable: scenePlans.filter((scene) => visited.has(scene.id)) };
}

/**
 * Whether the script alone can be played from the entry scene to an ending.
 * Assets are not part of this: a text-only demo is still playable.
 */
export function textPlayability(plan: StoryStatusPlan): TextPlayability {
  const scenePlans = plan.scenePlans ?? [];
  if (scenePlans.length === 0) {
    return {
      playable: false,
      reason: '还没有分场企划',
      missingScriptTitles: [],
      reachableEndings: 0,
    };
  }
  const { entryKnown, reachable } = reachableScenes(plan);
  if (!entryKnown) {
    return {
      playable: false,
      reason: '企划没有起点场景',
      missingScriptTitles: [],
      reachableEndings: 0,
    };
  }
  const files = new Set(plan.scenes ?? []);
  const missingScriptTitles = reachable
    .filter((scene) => !files.has(scene.file))
    .map((scene) => scene.title);
  const reachableEndings = reachable.filter((scene) => scene.isEnding).length;
  if (missingScriptTitles.length > 0) {
    return {
      playable: false,
      reason: `${missingScriptTitles.length} 场还没有剧本`,
      missingScriptTitles,
      reachableEndings,
    };
  }
  if (reachableEndings === 0) {
    return {
      playable: false,
      reason: '从起点走不到任何结局',
      missingScriptTitles: [],
      reachableEndings,
    };
  }
  return { playable: true, reason: null, missingScriptTitles: [], reachableEndings };
}

export type AssetDir = 'background' | 'figure' | 'bgm' | 'vocal';

export interface AssetCoverageTask {
  id: string;
  kind: string;
  targetStem: string;
  assetFile?: string | null;
}

export interface AssetCoverage {
  ready: number;
  total: number;
  missing: AssetCoverageTask[];
}

export type AssetInventory = Readonly<Partial<Record<AssetDir, readonly string[]>>>;

const ASSET_DIR_BY_KIND: Record<string, AssetDir> = {
  background: 'background',
  figure: 'figure',
  bgm: 'bgm',
  sfx: 'vocal',
  tts: 'vocal',
};

function fileStem(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Planned assets that exist in the project, against the assets the plan asks for. */
export function assetCoverage(
  tasks: readonly AssetCoverageTask[],
  inventory: AssetInventory,
): AssetCoverage {
  const missing = tasks.filter((task) => {
    const dir = ASSET_DIR_BY_KIND[task.kind];
    if (!dir) return true;
    const files = inventory[dir] ?? [];
    if (task.assetFile && files.includes(task.assetFile)) return false;
    return !files.some((file) => fileStem(file) === task.targetStem);
  });
  return { ready: tasks.length - missing.length, total: tasks.length, missing };
}

/**
 * The story text the pipeline actually produced: spoken lines and branch
 * choices. Synopsis and worldbook are excluded on purpose, because a local
 * template echoes the brief there and would hide a lost setting.
 */
export function producedStoryText(plan: StoryStatusPlan): string {
  const lines = (plan.sceneDrafts ?? []).flatMap((draft) =>
    draft.beats.map((beat) => [beat.speaker, beat.text].filter(Boolean).join('：')),
  );
  const choices = (plan.branches?.edges ?? [])
    .map((edge) => edge.choice)
    .filter((choice): choice is string => Boolean(choice));
  return [...lines, ...choices].join('\n');
}

export interface BriefDeviation {
  lost: string[];
  total: number;
  kept: number;
}

const WORD_RUN = /[\p{L}\p{N}]+/gu;
const CLAUSE_SEPARATOR = /[^\p{L}\p{N}]+/u;

function bigrams(text: string): string[] {
  return (text.match(WORD_RUN) ?? []).flatMap((run) => {
    const chars = Array.from(run);
    return chars.slice(0, -1).map((char, index) => char + chars[index + 1]);
  });
}

/**
 * Clauses of the production brief that left no trace in the produced script.
 * A clause counts as kept when at least a quarter of its character bigrams,
 * and never fewer than one, appear in the produced text: short shared phrases
 * still count, so only settings the script never mentions are reported.
 */
export function briefDeviation(brief: string, produced: string): BriefDeviation {
  const producedBigrams = new Set(bigrams(produced));
  const lost: string[] = [];
  let total = 0;
  for (const clause of brief.split(CLAUSE_SEPARATOR).filter(Boolean)) {
    const clauseBigrams = bigrams(clause);
    if (clauseBigrams.length === 0) continue;
    total += 1;
    const matched = clauseBigrams.filter((bigram) => producedBigrams.has(bigram)).length;
    const needed = Math.max(1, Math.ceil(clauseBigrams.length * 0.25));
    if (matched < needed) lost.push(clause);
  }
  return { lost, total, kept: total - lost.length };
}
