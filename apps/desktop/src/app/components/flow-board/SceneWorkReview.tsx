import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Play } from 'lucide-react';
import type { ScenePlan, StoryPlan } from '../../lib/pipeline-types';
import { commandLabels, isMachineComment, type WebGalNode } from '../../lib/webgal-types';
import { getCommandSummary } from '../story-editor/command-presentation';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { readSceneFile, type SceneFileState } from './scene-file';

export interface SceneWorkReviewProps {
  projectPath: string;
  scene: ScenePlan;
  plan?: StoryPlan | null;
  busy?: boolean;
  onPlayFromLine?: (sceneFile: string, nodeIndex: number) => void;
  onEditLine?: (sceneFile: string, nodeIndex: number, text: string) => Promise<void>;
}

type FileState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; file: SceneFileState };

function isTextNode(node: WebGalNode): boolean {
  return node.type === 'dialogue' || node.type === 'narrator';
}

/** The speaker a line is shown under: WebGAL continues the previous one. */
function speakersByNode(nodes: WebGalNode[]): Map<string, string> {
  const speakers = new Map<string, string>();
  let current = '';
  for (const node of nodes) {
    if (node.type !== 'dialogue') continue;
    const own = node.character?.trim();
    if (own) current = own;
    if (current) speakers.set(node.id, current);
  }
  return speakers;
}

/**
 * The scene as the author reads it: one row per line of the script file, with
 * spoken lines editable in place and playable from the same row.
 */
export function SceneWorkReview({
  projectPath,
  scene,
  plan,
  busy = false,
  onPlayFromLine,
  onEditLine,
}: SceneWorkReviewProps) {
  const [state, setState] = useState<FileState>({ status: 'loading' });
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setState({ status: 'loading' });
    setDrafts({});
    setSaveError(null);
    try {
      const file = await readSceneFile(projectPath, scene.file);
      if (requestRef.current === request) setState({ status: 'loaded', file });
    } catch (error) {
      if (requestRef.current !== request) return;
      // Only the plan knows whether a script file was ever written; without it
      // a failed read stays an error instead of a guess.
      const written = plan?.scenes?.includes(scene.file) ?? true;
      setState(written ? { status: 'error', message: String(error) } : { status: 'missing' });
    }
  }, [plan, projectPath, scene.file]);

  useEffect(() => {
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  const rows = useMemo(() => {
    if (state.status !== 'loaded') return [];
    const speakers = speakersByNode(state.file.nodes);
    return state.file.nodes
      .map((node, index) => ({ node, index }))
      .filter(({ node }) => !isMachineComment(node));
  }, [state]);

  const draftIndexes = Object.keys(drafts)
    .map(Number)
    .sort((a, b) => a - b);
  const editable = Boolean(onEditLine);

  const save = useCallback(async (): Promise<boolean> => {
    if (!onEditLine || draftIndexes.length === 0) return true;
    setSaving(true);
    setSaveError(null);
    try {
      for (const index of draftIndexes) {
        await onEditLine(scene.file, index, drafts[index]);
      }
      await load();
      return true;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setSaving(false);
    }
  }, [draftIndexes, drafts, load, onEditLine, scene.file]);

  const play = useCallback(
    async (index: number) => {
      if (!(await save())) return;
      onPlayFromLine?.(scene.file, index);
    },
    [onPlayFromLine, save, scene.file],
  );

  const plannedBeats = useMemo(
    () => plan?.sceneDrafts?.find((draft) => draft.sceneId === scene.id)?.beats ?? [],
    [plan, scene.id],
  );

  if (state.status === 'loading') {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        读取场景文件…
      </p>
    );
  }

  if (state.status === 'error') {
    return (
      <div role="alert" className="flex items-start gap-2 text-xs text-destructive">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="break-words">
          读取 {scene.file} 失败：{state.message}
        </span>
      </div>
    );
  }

  if (state.status === 'missing') {
    return (
      <section className="space-y-2 text-xs">
        <p className="text-muted-foreground">本场还没有剧本。</p>
        {plannedBeats.length > 0 && (
          <ol className="space-y-1.5" aria-label="本场对白草稿">
            {plannedBeats.map((beat, index) => (
              <li key={index} className="border-l-2 border-border pl-2">
                <span className="font-semibold text-foreground">{beat.speaker || '旁白'}：</span>
                <span className="text-foreground/85">{beat.text}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <h3 className="font-semibold text-foreground">本场剧本</h3>
        {state.file.handSaved && (
          <span className="border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
            已手改
          </span>
        )}
        <span className="font-mono-family text-[10px] text-muted-foreground">{scene.file}</span>
        {editable && draftIndexes.length > 0 && (
          <Button
            type="button"
            size="sm"
            className="ml-auto"
            disabled={busy || saving}
            onClick={() => void save()}
          >
            {saving ? <Loader2 className="animate-spin" /> : null}
            保存修改（{draftIndexes.length} 处）
          </Button>
        )}
      </div>
      {saveError && (
        <p role="alert" className="break-words text-xs text-destructive">
          保存失败：{saveError}
        </p>
      )}
      <ol className="divide-y divide-border border border-border" aria-label="本场剧本行">
        {rows.map(({ node, index }) => {
          const speaker = speakersByNode(state.file.nodes).get(node.id);
          const text = drafts[index] ?? node.content;
          const canPlay = Boolean(onPlayFromLine);
          return (
            <li key={node.id} className="space-y-1.5 bg-surface-container-lowest p-2.5 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-mono-family text-[10px] text-muted-foreground">
                  {index + 1}
                </span>
                <span className="font-semibold text-foreground">
                  {isTextNode(node)
                    ? node.type === 'narrator'
                      ? '旁白'
                      : speaker || '对白'
                    : commandLabels[node.type]}
                </span>
                {canPlay && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    disabled={busy || saving}
                    aria-label={`${isTextNode(node) ? '从此句试玩' : '从此处试玩'}：第 ${index + 1} 行`}
                    onClick={() => void play(index)}
                  >
                    <Play /> 试玩
                  </Button>
                )}
              </div>
              {isTextNode(node) && editable ? (
                <Textarea
                  value={text}
                  aria-label={`改第 ${index + 1} 行`}
                  disabled={busy || saving}
                  onChange={(event) =>
                    setDrafts((current) => ({
                      ...current,
                      [index]: event.target.value,
                    }))
                  }
                  className="min-h-9 rounded-sm bg-surface-container-lowest text-xs leading-5"
                />
              ) : (
                <p className="break-words leading-5 text-foreground/85">
                  {isTextNode(node) ? node.content : getCommandSummary(node)}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
