import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Braces,
  Clock3,
  Eye,
  Loader2,
  PencilLine,
  RotateCcw,
  SkipForward,
  SquareArrowOutUpRight,
  Trash2,
  Upload,
  Workflow,
  X,
} from "lucide-react";
import type { FlowStepView } from "../lib/flow-state";
import { stepTitle } from "../lib/flow-presentation";
import { isAssetQueueStep } from "../lib/pipeline-types";
import type {
  AssetQueueState,
  AssetTaskStatus,
  ScenePlan,
  StepStatus,
  StoryPlan,
} from "../lib/pipeline-types";
import { stepTruth, type AssetInventory } from "../lib/production-status";
import { readStepWork } from "../lib/step-work";
import { useConfirmDialog } from "../hooks/useConfirmDialog";
import type { PipelineEventRecord } from "./PipelineEventLedger";
import { SceneWorkReview } from "./flow-board/SceneWorkReview";
import { StepWorkView } from "./flow-board/StepWorkView";
import { isHandSavedSceneFile } from "./flow-board/scene-file";
import { Button } from "./ui/button";
import { ScrollArea } from "./ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Textarea } from "./ui/textarea";
import { cn } from "./ui/utils";

const STATUS: Record<StepStatus, { label: string; className: string }> = {
  pending: { label: "待运行", className: "bg-muted-foreground" },
  running: { label: "运行中", className: "bg-blue-500" },
  succeeded: { label: "已完成", className: "bg-emerald-500" },
  failed: { label: "失败", className: "bg-destructive" },
  awaitingInput: { label: "待输入", className: "bg-amber-500" },
  skipped: { label: "已跳过", className: "bg-muted-foreground" },
};

const ASSET_STATUS: Record<
  AssetTaskStatus,
  { label: string; className: string }
> = {
  pending: { label: "等待", className: "bg-muted-foreground" },
  running: { label: "生成中", className: "bg-blue-500" },
  retrying: { label: "重试中", className: "bg-amber-500" },
  succeeded: { label: "已完成", className: "bg-emerald-500" },
  failed: { label: "失败", className: "bg-destructive" },
};

export interface FlowStepInspectorProps {
  selected: FlowStepView | null;
  busy: boolean;
  detached: boolean;
  onClose: () => void;
  onRetry: (stepId: string) => void;
  onSkip: (stepId: string) => void;
  onPromptRerun: (stepId: string, prompt: string) => void;
  onOpenArtifact?: (step: FlowStepView) => void;
  events?: readonly PipelineEventRecord[];
  assetQueue?: AssetQueueState | null;
  onPreviewAssetArtifact?: (taskId: string, attempt: number) => Promise<string>;
  onDeleteAssetArtifact?: (taskId: string, attempt: number) => Promise<void>;
  onPromoteAssetArtifact?: (taskId: string, attempt: number) => Promise<void>;
  onBindImportedAudio?: (taskId: string, filename: string) => Promise<void>;
  /** Imported audio filenames keyed by asset directory, for manual tasks. */
  importedAudioByDir?: Record<string, string[]>;
  selectedScene?: ScenePlan | null;
  dependencySteps?: readonly FlowStepView[];
  onDependenciesChange?: (stepId: string, dependsOn: string[]) => Promise<void>;
  onRunScene?: (sceneId: string) => void;
  onApproveScene?: (sceneId: string) => void;
  onUnlockScene?: (sceneId: string) => void;
  onPreviewScene?: (scene: ScenePlan) => void;
  /** Project root, so the inspector can read the scene file the author reviews. */
  projectPath?: string;
  plan?: StoryPlan | null;
  assetInventory?: AssetInventory;
  onPlayFromLine?: (sceneFile: string, nodeIndex: number) => void;
  onEditSceneLine?: (sceneFile: string, nodeIndex: number, text: string) => Promise<void>;
}

const PENDING_MANUAL_IMPORT_PREFIX = "pending manual import:";
const PENDING_CONFIGURATION_PREFIX = "pending configuration:";

/** The asset directory a manual audio task binds into. */
function audioDirForKind(kind: string) {
  if (kind === "bgm") return "bgm";
  if (kind === "sfx") return "vocal";
  return null;
}

/** Why a task is still pending, so the UI can offer the matching next action. */
function pendingReason(
  error: string | null | undefined,
): "manual" | "configuration" | null {
  if (error?.startsWith(PENDING_MANUAL_IMPORT_PREFIX)) return "manual";
  if (error?.startsWith(PENDING_CONFIGURATION_PREFIX)) return "configuration";
  return null;
}

function formatted(value: string | null | undefined) {
  if (!value) return "";
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

function duration(ms: number | null | undefined) {
  if (ms == null) return "未完成";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function timestamp(value: number | null | undefined) {
  if (value == null) return "未记录";
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function tokenUsage(input: number | null | undefined, output: number | null | undefined) {
  if (input == null && output == null) return "未记录";
  return `输入 ${input ?? "未记录"} · 输出 ${output ?? "未记录"}`;
}

function DataBlock({
  value,
  tone = "default",
}: {
  value: string;
  tone?: "default" | "error";
}) {
  return (
    <pre
      className={cn(
        "max-h-72 overflow-auto whitespace-pre-wrap break-words border border-border/70 bg-surface-container-lowest p-3 font-mono-family text-[11px] leading-5",
        tone === "error"
          ? "border-destructive/30 bg-destructive/5 text-destructive"
          : "text-foreground/85",
      )}
    >
      {formatted(value)}
    </pre>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-2 font-mono-family text-[10px] font-semibold text-muted-foreground">
      {children}
    </h3>
  );
}

export function FlowStepInspector({
  selected,
  busy,
  detached,
  onClose,
  onRetry,
  onSkip,
  onPromptRerun,
  onOpenArtifact,
  events = [],
  assetQueue = null,
  onPreviewAssetArtifact,
  onDeleteAssetArtifact,
  onPromoteAssetArtifact,
  onBindImportedAudio,
  importedAudioByDir,
  selectedScene,
  dependencySteps = [],
  onDependenciesChange,
  onRunScene,
  onApproveScene,
  onUnlockScene,
  onPreviewScene,
  projectPath,
  plan,
  assetInventory,
  onPlayFromLine,
  onEditSceneLine,
}: FlowStepInspectorProps) {
  const [dependencyDraft, setDependencyDraft] = useState(selected?.dependsOn ?? []);
  const [dependencyError, setDependencyError] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState(selected?.prompt ?? "");
  const [artifactBusy, setArtifactBusy] = useState<string | null>(null);
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [artifactPreviews, setArtifactPreviews] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    setPromptDraft(selected?.prompt ?? "");
    setDependencyDraft(selected?.dependsOn ?? []);
    setDependencyError(null);
    setArtifactBusy(null);
    setArtifactError(null);
    setArtifactPreviews({});
  }, [selected?.id, selected?.prompt, selected?.dependsOn]);

  const { confirm, confirmDialog } = useConfirmDialog();

  /** Runs a production action, asking first when it would overwrite a hand-saved scene. */
  const guardOverwrite = useCallback(
    async (action: () => void) => {
      const file = selectedScene?.file;
      if (
        file &&
        projectPath &&
        (await isHandSavedSceneFile(projectPath, file))
      ) {
        const confirmed = await confirm({
          title: "重跑会覆盖你的手改",
          description: `${file} 是你手动保存的版本。重跑会用生产结果覆盖它，手改内容无法恢复。`,
          confirmLabel: "仍然重跑",
          destructive: true,
        });
        if (!confirmed) return;
      }
      action();
    },
    [confirm, projectPath, selectedScene?.file],
  );

  if (!selected) {
    if (!selectedScene) return null;
    return (
      <aside
        aria-label={`${selectedScene.title || selectedScene.id} 场景检查器`}
        className="flex h-full flex-col gap-3 p-4 overflow-auto"
      >
        <header className="flex items-center justify-between">
          <h2>{selectedScene.title || selectedScene.id}</h2>
          <Button autoFocus variant="ghost" onClick={onClose} aria-label="关闭检查器">
            <X />
          </Button>
        </header>
        <p>{selectedScene.file}</p>
        <p>{selectedScene.summary}</p>
        {selectedScene.emotionalArc && <p>情绪走向：{selectedScene.emotionalArc}</p>}
        {selectedScene.requiredBeats?.length ? (
          <p>必备节拍：{selectedScene.requiredBeats.join('、')}</p>
        ) : null}
        {selectedScene.forbiddenReveals?.length ? (
          <p>禁止剧透：{selectedScene.forbiddenReveals.join('、')}</p>
        ) : null}
        <p>当前运行没有此场景的执行记录。</p>
        {projectPath && (
          <SceneWorkReview
            projectPath={projectPath}
            scene={selectedScene}
            plan={plan}
            busy={busy}
            onPlayFromLine={onPlayFromLine}
            onEditLine={onEditSceneLine}
          />
        )}
        <div className="flex flex-wrap gap-2">
          {onRunScene && (
            <Button
              disabled={busy || selectedScene.approvalStatus === 'approved'}
              onClick={() => void guardOverwrite(() => onRunScene(selectedScene.id))}
            >
              生成本场
            </Button>
          )}
          {onApproveScene && selectedScene.approvalStatus === 'drafted' && (
            <Button disabled={busy} onClick={() => onApproveScene(selectedScene.id)}>
              批准本场
            </Button>
          )}
          {onUnlockScene && selectedScene.approvalStatus === 'approved' && (
            <Button disabled={busy} onClick={() => onUnlockScene(selectedScene.id)}>
              解锁本场
            </Button>
          )}
          {onPreviewScene && (
            <Button disabled={busy} onClick={() => onPreviewScene(selectedScene)}>
              试玩
            </Button>
          )}
        </div>
        {confirmDialog}
      </aside>
    );
  }

  const state = STATUS[selected.status];
  const truth = stepTruth(selected);
  const work = readStepWork(selected.output);
  const stepEvents = events.filter(
    (record) => "stepId" in record.event && record.event.stepId === selected.id,
  );
  const showAssetQueue =
    selected.kind === "asset" && isAssetQueueStep(selected);
  const runArtifactAction = async (
    key: string,
    action: () => Promise<void>,
  ) => {
    setArtifactBusy(key);
    setArtifactError(null);
    try {
      await action();
    } catch (error) {
      setArtifactError(String(error));
    } finally {
      setArtifactBusy(null);
    }
  };

  return (
    <aside
      aria-label={`${selected.id} 步骤检查器`}
      className="flex h-full min-h-0 flex-col border-l border-border bg-surface-container-lowest"
    >
      <header className="shrink-0 border-b border-border bg-surface-container-low px-4 py-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 border border-border bg-surface-container p-1.5 text-primary">
            <Workflow className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-semibold">
                {stepTitle(selected.id)}
              </h2>
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  truth.level === "needsReview" ? "bg-amber-500" : state.className,
                )}
                aria-hidden="true"
              />
              <span>{truth.label}</span>
              <span aria-hidden="true">/</span>
              <span>尝试 {selected.attempt}</span>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="关闭步骤检查器"
            autoFocus
          >
            <X />
          </Button>
        </div>
      </header>

      <Tabs key={selected.id} defaultValue="work" className="min-h-0 flex-1 gap-0">
        <TabsList className="h-10 w-full shrink-0 justify-start rounded-none border-b border-border bg-surface-container-lowest p-0">
          <TabsTrigger
            value="work"
            className="h-10 rounded-none border-0 px-4 text-xs data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:bg-transparent"
          >
            <BookOpen /> 作品
          </TabsTrigger>
          <TabsTrigger
            value="tech"
            className="h-10 rounded-none border-0 px-4 text-xs data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:bg-transparent"
          >
            <Braces /> 技术详情
          </TabsTrigger>
        </TabsList>

        <TabsContent value="work" className="min-h-0 flex-1">
          <ScrollArea className="h-full">
            <div className="space-y-5 p-4">
              {selected.error && (
                <section role="alert">
                  <div className="mb-2 flex items-center gap-2 text-xs font-medium text-destructive">
                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                    执行失败
                  </div>
                  <DataBlock value={selected.error} tone="error" />
                </section>
              )}

              {selectedScene && (
                <section className="rounded-lg border border-border bg-surface-container-low p-3.5 text-xs">
                  <SectionLabel>分场合约 (Scene Contract)</SectionLabel>
                  <div className="mt-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">
                        {selectedScene.title || selectedScene.id}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {selectedScene.file}
                      </span>
                    </div>
                    {selectedScene.emotionalArc && (
                      <p className="text-muted-foreground">
                        <strong className="text-foreground">情绪走向：</strong>{" "}
                        {selectedScene.emotionalArc}
                      </p>
                    )}
                    {selectedScene.requiredBeats &&
                      selectedScene.requiredBeats.length > 0 && (
                        <div>
                          <strong className="text-foreground">
                            必备节拍：
                          </strong>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                            {selectedScene.requiredBeats.map((b, i) => (
                              <li key={i}>{b}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    {selectedScene.forbiddenReveals &&
                      selectedScene.forbiddenReveals.length > 0 && (
                        <div>
                          <strong className="text-destructive">
                            禁止剧透：
                          </strong>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-destructive/90">
                            {selectedScene.forbiddenReveals.map((r, i) => (
                              <li key={i}>{r}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    <div className="flex flex-wrap gap-2 border-t border-border/60 pt-2.5">
                      {onRunScene && (
                        <Button
                          size="sm"
                          disabled={
                            busy || selectedScene.approvalStatus === "approved"
                          }
                          onClick={() =>
                            void guardOverwrite(() => onRunScene(selectedScene.id))
                          }
                        >
                          生成本场
                        </Button>
                      )}
                      {selectedScene.approvalStatus === "approved"
                        ? onUnlockScene && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => onUnlockScene(selectedScene.id)}
                            >
                              解锁本场
                            </Button>
                          )
                        : onApproveScene && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => onApproveScene(selectedScene.id)}
                            >
                              通过并锁定
                            </Button>
                          )}
                      {onPreviewScene && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => onPreviewScene(selectedScene)}
                        >
                          试玩本场
                        </Button>
                      )}
                    </div>
                  </div>
                </section>
              )}

              {selectedScene && projectPath && (
                <SceneWorkReview
                  projectPath={projectPath}
                  scene={selectedScene}
                  plan={plan}
                  busy={busy}
                  onPlayFromLine={onPlayFromLine}
                  onEditLine={onEditSceneLine}
                />
              )}

              <section>
                <SectionLabel>本步产出</SectionLabel>
                <StepWorkView work={work} assetInventory={assetInventory} />
              </section>

              {showAssetQueue && (
                <section>
                  <SectionLabel>资产任务</SectionLabel>
                  {artifactError && (
                    <div
                      role="alert"
                      className="mb-3 flex items-start gap-2 border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive"
                    >
                      <AlertTriangle
                        className="mt-0.5 size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="break-words">{artifactError}</span>
                    </div>
                  )}
                  {assetQueue?.tasks.length ? (
                    <ol
                      className="divide-y divide-border border border-border"
                      aria-label="资产任务列表"
                    >
                      {assetQueue.tasks.map((task) => {
                        const status = ASSET_STATUS[task.status];
                        const error =
                          task.error ??
                          task.attempts[task.attempts.length - 1]?.error;
                        const pending = pendingReason(task.error);
                        const audioDir = audioDirForKind(task.kind);
                        const importCandidates =
                          task.status === "pending" &&
                          pending === "manual" &&
                          audioDir
                            ? (importedAudioByDir?.[audioDir] ?? [])
                            : [];
                        return (
                          <li
                            key={task.id}
                            className="space-y-2 bg-surface-container-lowest p-3 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  "size-1.5 shrink-0 rounded-full",
                                  task.status === 'succeeded' && task.usedLocalFallback && !audioDir
                                    ? 'bg-amber-500'
                                    : status.className,
                                )}
                                aria-hidden="true"
                              />
                              <strong
                                className="min-w-0 flex-1 truncate"
                                title={task.targetStem}
                              >
                                {task.targetStem}
                              </strong>
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                {task.kind} ·{' '}
                                {task.status === 'succeeded' && task.usedLocalFallback
                                  ? audioDir
                                    ? '本地音频'
                                    : '待补充素材'
                                  : status.label}
                              </span>
                            </div>
                            <p className="break-words leading-5 text-foreground/85">
                              {task.prompt}
                            </p>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono-family text-[10px] text-muted-foreground">
                              <span>场景 {task.sceneRef || "未指定"}</span>
                              {task.characterRef && (
                                <span>角色 {task.characterRef}</span>
                              )}
                              <span>
                                重试 {Math.max(0, task.attempts.length - 1)}
                              </span>
                            </div>
                            {task.assetFile && (!task.usedLocalFallback || audioDir) && (
                              <p className="break-all font-mono-family text-[10px] text-emerald-700 dark:text-emerald-400">
                                {task.usedLocalFallback ? '本地音频' : '正式素材'} {task.assetFile}
                              </p>
                            )}
                            {task.attempts
                              .filter(
                                (attempt) =>
                                  attempt.artifact && (!attempt.usedLocalFallback || audioDir),
                              )
                              .map((attempt) => {
                                const key = `${task.id}:${attempt.attempt}`;
                                const preview = artifactPreviews[key];
                                return (
                                  <div
                                    key={key}
                                    className="space-y-2 border-t border-border/70 pt-2"
                                  >
                                    <p className="break-all font-mono-family text-[10px] text-muted-foreground">
                                      候选 {attempt.attempt} ·{" "}
                                      {attempt.artifact}
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {onPreviewAssetArtifact && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          disabled={artifactBusy !== null}
                                          aria-label={`预览 ${task.targetStem} 候选 ${attempt.attempt}`}
                                          onClick={() =>
                                            void runArtifactAction(
                                              `preview:${key}`,
                                              async () => {
                                                const data =
                                                  await onPreviewAssetArtifact(
                                                    task.id,
                                                    attempt.attempt,
                                                  );
                                                setArtifactPreviews(
                                                  (current) => ({
                                                    ...current,
                                                    [key]: data,
                                                  }),
                                                );
                                              },
                                            )
                                          }
                                        >
                                          {artifactBusy === `preview:${key}` ? (
                                            <Loader2 className="animate-spin" />
                                          ) : (
                                            <Eye />
                                          )}
                                          预览
                                        </Button>
                                      )}
                                      {onPromoteAssetArtifact && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          disabled={artifactBusy !== null}
                                          aria-label={`应用 ${task.targetStem} 候选 ${attempt.attempt} 到素材库`}
                                          onClick={() =>
                                            void runArtifactAction(
                                              `promote:${key}`,
                                              () =>
                                                onPromoteAssetArtifact(
                                                  task.id,
                                                  attempt.attempt,
                                                ),
                                            )
                                          }
                                        >
                                          {artifactBusy === `promote:${key}` ? (
                                            <Loader2 className="animate-spin" />
                                          ) : (
                                            <Upload />
                                          )}
                                          应用到素材库
                                        </Button>
                                      )}
                                      {onDeleteAssetArtifact && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          className="text-destructive"
                                          disabled={artifactBusy !== null}
                                          aria-label={`删除 ${task.targetStem} 候选 ${attempt.attempt}`}
                                          onClick={() =>
                                            void runArtifactAction(
                                              `delete:${key}`,
                                              async () => {
                                                await onDeleteAssetArtifact(
                                                  task.id,
                                                  attempt.attempt,
                                                );
                                                setArtifactPreviews(
                                                  (current) => {
                                                    const next = { ...current };
                                                    delete next[key];
                                                    return next;
                                                  },
                                                );
                                              },
                                            )
                                          }
                                        >
                                          {artifactBusy === `delete:${key}` ? (
                                            <Loader2 className="animate-spin" />
                                          ) : (
                                            <Trash2 />
                                          )}
                                          删除
                                        </Button>
                                      )}
                                    </div>
                                    {preview?.startsWith("data:image/") && (
                                      <img
                                        src={preview}
                                        alt={`${task.targetStem} 候选 ${attempt.attempt}`}
                                        className="max-h-48 w-full object-contain"
                                      />
                                    )}
                                    {preview?.startsWith("data:audio/") && (
                                      <audio
                                        src={preview}
                                        controls
                                        className="w-full"
                                        aria-label={`${task.targetStem} 候选 ${attempt.attempt} 音频预览`}
                                      />
                                    )}
                                  </div>
                                );
                              })}
                            {pending === "manual" && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                BGM/音效不支持 AI
                                生成，请在素材库导入音频后绑定到该任务。
                              </p>
                            )}
                            {pending === "configuration" && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                该媒体任务等待供应商配置，可在 AI
                                设置中补齐后重跑。
                              </p>
                            )}
                            {importCandidates.length > 0 &&
                              onBindImportedAudio && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] text-muted-foreground">
                                    绑定已导入音频
                                  </span>
                                  {importCandidates.map((filename) => {
                                    const key = `bind:${task.id}:${filename}`;
                                    return (
                                      <Button
                                        key={key}
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={artifactBusy !== null}
                                        aria-label={`绑定 ${task.targetStem} 已导入音频 ${filename}`}
                                        onClick={() =>
                                          void runArtifactAction(key, () =>
                                            onBindImportedAudio(
                                              task.id,
                                              filename,
                                            ),
                                          )
                                        }
                                      >
                                        {artifactBusy === key ? (
                                          <Loader2 className="animate-spin" />
                                        ) : (
                                          <Upload />
                                        )}
                                        {filename}
                                      </Button>
                                    );
                                  })}
                                </div>
                              )}
                            {error && (
                              <p className="break-words text-[11px] text-destructive">
                                {error}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      暂无资产任务
                    </p>
                  )}
                </section>
              )}
            </div>
          </ScrollArea>
        </TabsContent>

        <TabsContent value="tech" className="min-h-0 flex-1">
          <ScrollArea className="h-full">
            <div className="space-y-5 p-4">
              {selected.dependsOn.length > 0 && (
                <section>
                  <SectionLabel>前置依赖</SectionLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {selected.dependsOn.map((dependency) => (
                      <code
                        key={dependency}
                        className="border border-border bg-surface-container-low px-2 py-1 text-[11px] text-foreground"
                      >
                        {stepTitle(dependency)}
                      </code>
                    ))}
                  </div>
                </section>
              )}

              {onDependenciesChange && selected.status === 'pending' && (
                <details>
                  <summary className="cursor-pointer text-xs">调整前置步骤</summary>
                  <div className="space-y-2 py-2">
                    {dependencySteps.filter((step) => step.id !== selected.id).map((step) => (
                      <label key={step.id} className="flex items-center gap-2 text-xs">
                        <input type="checkbox" aria-label={`等待${stepTitle(step.id)}`}
                          checked={dependencyDraft.includes(step.id)}
                          disabled={busy}
                          onChange={(event) => setDependencyDraft((current) => event.target.checked
                            ? [...current, step.id] : current.filter((id) => id !== step.id))} />
                        {stepTitle(step.id)}
                      </label>
                    ))}
                    <Button size="sm" disabled={busy} onClick={() => {
                      setDependencyError(null);
                      void onDependenciesChange(selected.id, dependencyDraft).catch((error) => setDependencyError(String(error)));
                    }}>保存前置步骤</Button>
                    {dependencyError && <p role="alert">{dependencyError}</p>}
                  </div>
                </details>
              )}

              <section>
                <SectionLabel>步骤要求</SectionLabel>
                <Textarea
                  value={promptDraft}
                  onChange={(event) => setPromptDraft(event.target.value)}
                  placeholder="留空时沿用生产目标"
                  aria-label={`${selected.id} 步骤 Prompt`}
                  className="min-h-28 rounded-sm bg-surface-container-lowest font-mono-family text-[11px] leading-5"
                  disabled={selected.status === "running" || busy}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  disabled={
                    busy ||
                    selected.status === "running" ||
                    promptDraft === selected.prompt
                  }
                  onClick={() =>
                    void guardOverwrite(() =>
                      onPromptRerun(selected.id, promptDraft),
                    )
                  }
                >
                  <PencilLine /> 保存并重跑
                </Button>
              </section>

              <section>
                <SectionLabel>结构化输出</SectionLabel>
                {selected.output ? (
                  <DataBlock value={selected.output} />
                ) : (
                  <p className="text-xs text-muted-foreground">暂无输出</p>
                )}
              </section>

              <section>
                <SectionLabel>执行记录</SectionLabel>
            {selected.history.length ? (
              <div className="divide-y divide-border">
                {[...selected.history].reverse().map((attempt) => (
                  <details
                    key={attempt.attempt}
                    className="group px-4 py-3"
                    open={attempt.attempt === selected.attempt}
                  >
                    <summary className="flex cursor-pointer list-none items-center gap-2 text-xs">
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          attempt.error
                            ? "bg-destructive"
                            : attempt.finishedAt
                              ? "bg-emerald-500"
                              : "bg-blue-500",
                        )}
                        aria-hidden="true"
                      />
                      <span className="font-semibold">
                        尝试 {attempt.attempt}
                      </span>
                      <span className="ml-auto flex items-center gap-1 font-mono-family text-[10px] text-muted-foreground">
                        <Clock3 className="size-3" aria-hidden="true" />
                        {duration(attempt.durationMs)}
                      </span>
                    </summary>
                    <div className="mt-4 space-y-4 border-l border-border pl-3">
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                        <div>
                          <dt className="text-muted-foreground">开始</dt>
                          <dd className="mt-0.5 font-mono-family">
                            {timestamp(attempt.startedAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">结束</dt>
                          <dd className="mt-0.5 font-mono-family">
                            {timestamp(attempt.finishedAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">成本</dt>
                          <dd className="mt-0.5 font-mono-family">
                            {attempt.cost == null ? "未记录" : attempt.cost}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Token</dt>
                          <dd className="mt-0.5 font-mono-family">
                            {tokenUsage(
                              attempt.promptTokens,
                              attempt.completionTokens,
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">降级</dt>
                          <dd className="mt-0.5">
                            {attempt.downgrade ?? "无"}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-muted-foreground">回滚快照</dt>
                          <dd className="mt-0.5 break-all font-mono-family">
                            {attempt.rollbackSnapshot ?? "无"}
                          </dd>
                        </div>
                      </dl>
                      <section>
                        <SectionLabel>输入快照</SectionLabel>
                        <DataBlock value={attempt.inputSnapshot} />
                      </section>
                      {attempt.output && (
                        <section>
                          <SectionLabel>输出</SectionLabel>
                          <DataBlock value={attempt.output} />
                        </section>
                      )}
                      {attempt.error && (
                        <section>
                          <SectionLabel>错误</SectionLabel>
                          <DataBlock value={attempt.error} tone="error" />
                        </section>
                      )}
                      {attempt.diff && (
                        <section>
                          <SectionLabel>变更差异</SectionLabel>
                          <DataBlock value={attempt.diff} />
                        </section>
                      )}
                      {attempt.warnings.length > 0 && (
                        <section>
                          <SectionLabel>警告</SectionLabel>
                          <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">
                            {attempt.warnings.map((warning, index) => (
                              <li key={`${index}-${warning}`}>{warning}</li>
                            ))}
                          </ul>
                        </section>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            ) : (
              <p className="p-4 text-xs text-muted-foreground">暂无执行记录</p>
            )}
              </section>

              <section>
                <SectionLabel>运行日志</SectionLabel>
            {stepEvents.length ? (
              <ol className="divide-y divide-border">
                {stepEvents.map(({ event, receivedAt }, index) => (
                  <li
                    key={`${receivedAt}-${event.type}-${index}`}
                    className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 px-4 py-3 text-xs"
                  >
                    <time className="font-mono-family text-[10px] text-muted-foreground">
                      {new Date(receivedAt).toLocaleTimeString("zh-CN", {
                        hour12: false,
                      })}
                    </time>
                    <span>
                      {event.type === "stepStarted" && "开始执行"}
                      {event.type === "stepSucceeded" && "执行完成"}
                      {event.type === "stepSkipped" && "已跳过"}
                      {event.type === "stepFailed" &&
                        `执行失败：${event.error}`}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="p-4 text-xs text-muted-foreground">
                暂无此步骤的运行日志
              </p>
            )}
              </section>
            </div>
          </ScrollArea>
        </TabsContent>
      </Tabs>

      <footer className="flex shrink-0 flex-wrap gap-2 border-t border-border bg-surface-container-low px-4 py-3">
        {selected.status === "succeeded" &&
          onOpenArtifact &&
          (["character", "asset"].includes(selected.kind) ||
            selected.id === "scene") && (
            <Button
              type="button"
              size="sm"
              onClick={() => onOpenArtifact(selected)}
            >
              <SquareArrowOutUpRight />
              {selected.kind === "character"
                ? "打开角色"
                : selected.kind === "asset"
                  ? "打开资源库"
                  : "打开场景"}
            </Button>
          )}
        {selected.status !== "running" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void guardOverwrite(() => onRetry(selected.id))}
          >
            <RotateCcw /> 从此步重跑
          </Button>
        )}
        {selected.status === "pending" && !detached && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onSkip(selected.id)}
          >
            <SkipForward /> 跳过
          </Button>
        )}
      </footer>
      {confirmDialog}
    </aside>
  );
}
