import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDrag, useDrop } from 'react-dnd';
import { convertFileSrc } from '@tauri-apps/api/core';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Clipboard,
  Code2,
  Copy,
  FileText,
  GitBranch,
  GripVertical,
  Image,
  MoreHorizontal,
  Music,
  Play,
  Plus,
  Scissors,
  Search,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { Character } from '../../lib/character-types';
import { serializeScene, type SceneHeader } from '../../lib/webgal-ipc';
import type { WebGalCommandType, WebGalNode } from '../../lib/webgal-types';
import {
  categoryLabels,
  categoryTagClass,
  commandCategories,
  commandLabels,
  getCommandCategory,
  isMachineComment,
  isMetadataComment,
} from '../../lib/webgal-types';
import { figureLabel } from '../../lib/node-display';
import type { NodeDiffEntry } from '../../lib/node-diff';
import { PreviewNodeCard } from '../PreviewNodeCard';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { commandIconFor, getCommandSummary } from './command-presentation';
import {
  formatInlineCue,
  partitionOpeningSetup,
  summarizeOpeningSetup,
  validateSingleLineWebGalSource,
  type IndexedSceneNode,
} from './script-denoise';

export type ScriptStreamDisplayMode = 'stream' | 'compact';

interface ScriptCommandStreamProps {
  nodes: WebGalNode[];
  selectedNode: WebGalNode | null;
  currentSceneName: string;
  sceneHeaders?: Record<string, SceneHeader>;
  onSelectNode: (node: WebGalNode) => void;
  onInsertNode: (type: WebGalCommandType, atIndex: number) => void;
  onDeleteNode?: (nodeId: string) => void;
  onCopyNode?: (nodeId: string) => void;
  onCutNode?: (nodeId: string) => void;
  onPasteNode?: (atIndex: number) => void;
  onReorderNodes?: (fromIndex: number, toIndex: number) => void;
  onJumpToIndex?: (index: number) => void;
  onCreateUnlockNode?: (sourceNode: WebGalNode, atIndex: number) => void;
  onSerializeNode?: (node: WebGalNode) => Promise<string>;
  onApplyNodeSource?: (nodeId: string, source: string) => Promise<boolean | void>;
  clipboardNode?: WebGalNode | null;
  characterColors?: Record<string, string>;
  characters?: Character[];
  searchQuery?: string;
  previewEntries?: NodeDiffEntry[];
  projectPath?: string;
  displayMode?: ScriptStreamDisplayMode;
  /** One-shot request to scroll a command into view; a new token asks again. */
  revealRequest?: { nodeId: string; token: number } | null;
}

const CMD_ITEM = 'script-command';

function InsertZone({
  atIndex,
  onInsert,
  compact = false,
}: {
  atIndex: number;
  onInsert: (type: WebGalCommandType, atIndex: number) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const insertCommand = useCallback(
    (type: WebGalCommandType) => {
      onInsert(type, atIndex);
      setOpen(false);
    },
    [atIndex, onInsert],
  );

  return (
    <div
      className={`group relative mx-auto flex items-center justify-center ${
        compact ? 'h-1.5' : 'h-6'
      } max-w-3xl`}
    >
      <div
        className={`absolute inset-x-0 top-1/2 h-px ${
          compact
            ? 'bg-transparent group-hover:bg-primary/25'
            : 'bg-outline-variant/20 group-hover:bg-secondary/40'
        } transition-colors`}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="relative z-10 flex h-4 w-4 items-center justify-center rounded-full border border-outline-variant/30 bg-surface-bright text-[9px] text-muted-foreground opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100 hover:border-primary hover:text-primary data-[state=open]:opacity-100"
            title="插入指令"
            aria-label="插入指令"
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="bottom"
          align="center"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 rounded border border-border bg-surface-container-high p-3 shadow-lg"
        >
          <div className="mb-2 text-xs font-semibold text-muted-foreground">插入指令</div>
          {Object.entries(commandCategories).map(([category, types]) => (
            <div key={category} className="mb-2 last:mb-0">
              <div className="mb-1 text-[11px] font-medium text-on-surface-variant/70">
                {categoryLabels[category] || category}
              </div>
              <div className="flex flex-wrap gap-1">
                {types.map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => insertCommand(type)}
                    className="rounded-sm border border-outline-variant/30 px-2 py-1 text-[11px] text-on-surface-variant hover:border-primary hover:text-primary transition-colors"
                  >
                    {commandLabels[type]}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function InlineNodeSourceEditor({
  node,
  onSerializeNode,
  onApplyNodeSource,
  onClose,
}: {
  node: WebGalNode;
  onSerializeNode: (node: WebGalNode) => Promise<string>;
  onApplyNodeSource?: (nodeId: string, source: string) => Promise<boolean | void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    onSerializeNode(node)
      .then((text) => {
        if (!cancelled) {
          setDraft(text.trimEnd());
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [node, onSerializeNode]);

  const handleApply = async () => {
    if (!onApplyNodeSource) return;
    const validationError = validateSingleLineWebGalSource(draft);
    if (validationError) {
      setError(validationError);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const applied = await onApplyNodeSource(node.id, draft);
      if (applied !== false) {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="mt-1.5 rounded-lg border border-border bg-surface-container-low/80 px-3 py-2"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
        <span className="font-medium">WebGAL 源码</span>
        <div className="flex items-center gap-1.5">
          {onApplyNodeSource && (
            <button
              type="button"
              disabled={loading || saving}
              onClick={() => { void handleApply(); }}
              className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground disabled:opacity-50"
            >
              <Check className="size-3" />
              <span>应用</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-0.5 rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-surface-container hover:text-foreground"
          >
            <X className="size-3" />
            <span>收起</span>
          </button>
        </div>
      </div>
      <textarea
        rows={1}
        aria-label="单行 WebGAL 源码"
        value={loading ? '正在加载源码…' : draft}
        disabled={loading || saving || !onApplyNodeSource}
        onChange={(event) => {
          setDraft(event.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && onApplyNodeSource) {
            event.preventDefault();
            void handleApply();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
        spellCheck={false}
        className="w-full resize-none rounded-md border border-border bg-surface-container-lowest px-2.5 py-1.5 font-mono-family text-xs leading-relaxed text-foreground focus:border-primary/60 focus:outline-none disabled:opacity-70"
      />
      {error && (
        <p role="alert" className="mt-1 text-[11px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

interface ScriptRowProps {
  node: WebGalNode;
  index: number;
  selected: boolean;
  Icon: ReturnType<typeof commandIconFor>;
  tagLabel: string;
  tagClass: string;
  isDialogue: boolean;
  isNarrator: boolean;
  isBackground: boolean;
  isBranch: boolean;
  charColor?: string;
  displayCharacter?: string;
  characterInherited?: boolean;
  continuationLines?: WebGalNode[];
  selectedNodeId?: string;
  expandedSourceNodeId: string | null;
  onToggleSource: (nodeId: string) => void;
  onSerializeNode: (node: WebGalNode) => Promise<string>;
  onApplyNodeSource?: (nodeId: string, source: string) => Promise<boolean | void>;
  onSelectNode: (node: WebGalNode) => void;
  onInsertNode: (type: WebGalCommandType, atIndex: number) => void;
  onDeleteNode?: (nodeId: string) => void;
  onCopyNode?: (nodeId: string) => void;
  onCutNode?: (nodeId: string) => void;
  onPasteNode?: (atIndex: number) => void;
  onReorderNodes?: (fromIndex: number, toIndex: number) => void;
  onJumpToIndex?: (index: number) => void;
  onCreateUnlockNode?: (sourceNode: WebGalNode, atIndex: number) => void;
  clipboardNode?: WebGalNode | null;
  query?: string;
  characters?: Character[];
  projectPath?: string;
}

function ScriptCommandCard({
  node,
  index,
  selected,
  Icon,
  tagLabel,
  tagClass,
  isDialogue,
  isBackground,
  isBranch,
  charColor,
  displayCharacter,
  characterInherited,
  continuationLines,
  selectedNodeId,
  expandedSourceNodeId,
  onToggleSource,
  onSerializeNode,
  onApplyNodeSource,
  onSelectNode,
  onInsertNode,
  onDeleteNode,
  onCopyNode,
  onCutNode,
  onPasteNode,
  onReorderNodes,
  onJumpToIndex,
  onCreateUnlockNode,
  clipboardNode,
  query,
  characters,
  projectPath,
}: ScriptRowProps) {
  const ref = useRef<HTMLDivElement>(null);
  const groupNodes = useMemo(
    () => [node, ...(continuationLines ?? [])],
    [continuationLines, node],
  );
  const activeSourceNode =
    groupNodes.find((candidate) => candidate.id === selectedNodeId) ?? node;
  const expandedNode =
    groupNodes.find((candidate) => candidate.id === expandedSourceNodeId) ?? null;

  const [{ isDragging }, drag, preview] = useDrag({
    type: CMD_ITEM,
    item: () => ({ index, id: node.id }),
    canDrag: () => Boolean(onReorderNodes) && !query,
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  });

  const [, drop] = useDrop({
    accept: CMD_ITEM,
    hover: (item: { index: number; id: string }, monitor) => {
      if (!ref.current || !onReorderNodes) return;
      const dragIndex = item.index;
      const hoverIndex = index;
      if (dragIndex === hoverIndex) return;
      const hoverBoundingRect = ref.current.getBoundingClientRect();
      const hoverMiddleY = (hoverBoundingRect.bottom - hoverBoundingRect.top) / 2;
      const clientOffset = monitor.getClientOffset();
      if (!clientOffset) return;
      const hoverClientY = clientOffset.y - hoverBoundingRect.top;
      if (dragIndex < hoverIndex && hoverClientY < hoverMiddleY) return;
      if (dragIndex > hoverIndex && hoverClientY > hoverMiddleY) return;
      onReorderNodes(dragIndex, hoverIndex);
      item.index = hoverIndex;
    },
  });

  drag(drop(ref));
  const canCreateUnlock =
    onCreateUnlockNode
    && ((node.type === 'changeBg'
      && (node.asset || node.content || '').trim()
      && (node.asset || node.content || '').trim() !== 'none')
      || (node.type === 'bgm'
        && (node.asset || node.content || '').trim()
        && (node.asset || node.content || '').trim() !== 'none'));
  const unlockLabel = node.type === 'changeBg' ? '加入CG鉴赏' : '加入BGM鉴赏';

  return (
    <div
      ref={preview}
      data-cmd-card
      data-cmd-index={index}
      data-node-id={node.id}
      className="group flex flex-col"
      style={{ opacity: isDragging ? 0.4 : 1 }}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={ref}
            className={`relative w-full max-w-3xl overflow-hidden rounded-xl border shadow-xs transition-all ${
              isBranch
                ? `border-2 bg-tertiary/5 ${selected ? 'border-tertiary' : 'border-tertiary/30'}`
                : `bg-surface-bright ${
                    selected
                      ? 'border-primary ring-1 ring-primary/20'
                      : 'border-outline-variant/40 hover:border-secondary'
                  }`
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectNode(node)}
              className="w-full p-4 text-left"
            >
              <div className={`absolute right-0 top-0 px-2 py-0.5 text-[10px] ${tagClass}`}>
                {tagLabel}
              </div>

              {isBackground ? (
                <div className="flex items-center gap-4">
                  <div className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded border border-outline-variant/20 bg-surface-container-highest">
                    {projectPath && (node.asset || node.content) ? (
                      <img
                        src={convertFileSrc(
                          `${projectPath}/game/background/${node.asset || node.content}`,
                        )}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Image className="h-5 w-5 text-on-surface-variant/30" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-foreground">
                      背景：{node.asset || node.content || '未选择背景'}
                    </p>
                  </div>
                </div>
              ) : node.type === 'bgm' || node.type === 'playEffect' || node.type === 'playVideo' ? (
                <div className="flex items-center gap-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-audio/25 bg-audio-soft">
                    <Music className="h-4 w-4 text-audio" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-0.5 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-audio">
                        {node.type === 'bgm'
                          ? '背景音乐'
                          : node.type === 'playEffect'
                            ? '音效'
                            : '视频'}
                      </span>
                      {node.volume !== undefined && (
                        <span className="text-[11px] text-muted-foreground">
                          音量 {node.volume}
                        </span>
                      )}
                    </div>
                    <p className="truncate font-mono-family text-xs text-foreground">
                      {node.asset || node.content || '未选择素材'}
                    </p>
                  </div>
                </div>
              ) : isDialogue ? (
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span
                      className={`text-sm font-bold ${characterInherited ? 'opacity-60' : ''}`}
                      style={charColor ? { color: charColor } : { color: 'var(--color-primary)' }}
                    >
                      {displayCharacter || '未指定角色'}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {[node, ...(continuationLines ?? [])].map((lineNode) => {
                      const merged = (continuationLines?.length ?? 0) > 0;
                      const lineSelected = merged && selectedNodeId === lineNode.id;
                      return (
                        <div key={lineNode.id}>
                          <div
                            role={merged ? 'button' : undefined}
                            tabIndex={merged ? 0 : undefined}
                            onClick={
                              merged
                                ? (e) => {
                                    e.stopPropagation();
                                    onSelectNode(lineNode);
                                  }
                                : undefined
                            }
                            className={`border-l-2 pl-3 py-1 text-sm leading-relaxed text-on-surface whitespace-pre-wrap transition-colors ${
                              lineSelected ? 'border-primary bg-primary/5' : 'border-primary/25'
                            }`}
                          >
                            {lineNode.content || '……'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : isBranch ? (
                <>
                  <div className="mb-3 flex items-center gap-2">
                    <GitBranch className="h-4 w-4 text-tertiary" />
                    <span className="font-semibold text-tertiary">
                      选项分支：{node.content || '剧情选择'}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {(node.choices?.length
                      ? node.choices
                      : [{ text: getCommandSummary(node), target: '@next' }]
                    ).map((choice, choiceIndex) => (
                      <div
                        key={`${node.id}-${choiceIndex}`}
                        className="flex items-center justify-between rounded-md border border-tertiary/20 bg-surface-bright px-3 py-1.5 text-xs"
                      >
                        <span>
                          {choiceIndex + 1}. {choice.text}
                        </span>
                        <span className="text-[11px] text-tertiary">→ {choice.target}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : node.type === 'changeFigure' ? (
                <div className="flex items-center gap-4">
                  <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded">
                    {projectPath
                    && (node.asset || node.content)
                    && (node.asset || node.content) !== 'none' ? (
                      <img
                        src={convertFileSrc(
                          `${projectPath}/game/figure/${node.asset || node.content}`,
                        )}
                        alt=""
                        className="h-full w-full object-contain object-top"
                      />
                    ) : (
                      <Users className="h-4 w-4 text-on-surface-variant/40" />
                    )}
                  </div>
                  <span className="min-w-0 truncate text-sm">
                    {figureLabel(node, characters)}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0 truncate text-sm">{getCommandSummary(node)}</span>
                </div>
              )}
            </button>

            <div className="absolute right-2 bottom-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSource(activeSourceNode.id);
                }}
                className="rounded p-1 text-muted-foreground hover:bg-surface-container-low hover:text-foreground"
                title="WebGAL 源码"
                aria-label="WebGAL 源码"
              >
                <Code2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                ref={onReorderNodes ? drag : undefined}
                onClick={(e) => e.stopPropagation()}
                className="rounded p-1 text-muted-foreground hover:bg-surface-container-low hover:text-foreground cursor-grab active:cursor-grabbing"
                title="拖拽排序"
                aria-label="拖拽排序"
              >
                <GripVertical className="h-3.5 w-3.5" />
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    onClick={(e) => e.stopPropagation()}
                    className="rounded p-1 text-muted-foreground hover:bg-surface-container-low hover:text-foreground"
                    title="更多操作"
                    aria-label="更多操作"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem onClick={() => onToggleSource(activeSourceNode.id)}>
                    <Code2 className="h-4 w-4" /> WebGAL 源码
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {onCopyNode && (
                    <DropdownMenuItem onClick={() => onCopyNode(node.id)}>
                      <Copy className="h-4 w-4" /> 复制
                    </DropdownMenuItem>
                  )}
                  {onCutNode && (
                    <DropdownMenuItem onClick={() => onCutNode(node.id)}>
                      <Scissors className="h-4 w-4" /> 剪切
                    </DropdownMenuItem>
                  )}
                  {onPasteNode && (
                    <DropdownMenuItem
                      onClick={() => onPasteNode(index)}
                      disabled={!clipboardNode}
                    >
                      <Clipboard className="h-4 w-4" /> 粘贴到此处
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onInsertNode(node.type, index + 1)}>
                    <Plus className="h-4 w-4" /> 在下方插入
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onInsertNode(node.type, index)}>
                    <ArrowRight className="h-4 w-4 -rotate-180" /> 在上方插入
                  </DropdownMenuItem>
                  {onJumpToIndex && (
                    <DropdownMenuItem onClick={() => onJumpToIndex(index)}>
                      <Play className="h-4 w-4" /> 从此处预览
                    </DropdownMenuItem>
                  )}
                  {canCreateUnlock && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => onCreateUnlockNode?.(node, index + 1)}>
                        <BookOpen className="h-4 w-4" /> {unlockLabel}
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  {onDeleteNode && (
                    <DropdownMenuItem
                      onClick={() => onDeleteNode(node.id)}
                      className="text-error focus:text-error"
                    >
                      <Trash2 className="h-4 w-4" /> 删除
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-40">
          <ContextMenuItem onClick={() => onToggleSource(activeSourceNode.id)} className="gap-2 text-xs">
            <Code2 className="h-3.5 w-3.5" /> WebGAL 源码
          </ContextMenuItem>
          <ContextMenuSeparator />
          {onCopyNode && (
            <ContextMenuItem onClick={() => onCopyNode(node.id)} className="gap-2 text-xs">
              <Copy className="h-3.5 w-3.5" /> 复制
            </ContextMenuItem>
          )}
          {onCutNode && (
            <ContextMenuItem onClick={() => onCutNode(node.id)} className="gap-2 text-xs">
              <Scissors className="h-3.5 w-3.5" /> 剪切
            </ContextMenuItem>
          )}
          {onPasteNode && (
            <ContextMenuItem
              onClick={() => onPasteNode(index)}
              disabled={!clipboardNode}
              className="gap-2 text-xs"
            >
              <Clipboard className="h-3.5 w-3.5" /> 粘贴到此处
            </ContextMenuItem>
          )}
          {canCreateUnlock && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onCreateUnlockNode?.(node, index + 1)}
                className="gap-2 text-xs"
              >
                <BookOpen className="h-3.5 w-3.5" /> {unlockLabel}
              </ContextMenuItem>
            </>
          )}
          {onDeleteNode && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onDeleteNode(node.id)}
                className="gap-2 text-xs text-error focus:text-error"
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      {expandedNode && (
        <div className="max-w-3xl">
          <InlineNodeSourceEditor
            node={expandedNode}
            onSerializeNode={onSerializeNode}
            onApplyNodeSource={onApplyNodeSource}
            onClose={() => onToggleSource(expandedNode.id)}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Dual-column denoised script row:
 * - Dialogue & narrator: left speaker column + right continuous script text.
 * - Staging directives (`changeBg`, `changeFigure`, `bgm`, etc.): lightweight
 *   inter-line cue aligned to the script flow, without pills, line numbers, or
 *   full-width horizontal borders.
 * - On-demand per-line WebGAL source drawer directly below the row.
 */
function ScriptFlowRow({
  node,
  index,
  selected,
  Icon,
  isDialogue,
  isNarrator,
  isBackground,
  isBranch,
  charColor,
  displayCharacter,
  characterInherited,
  continuationLines,
  selectedNodeId,
  expandedSourceNodeId,
  onToggleSource,
  onSerializeNode,
  onApplyNodeSource,
  onSelectNode,
  onInsertNode,
  onDeleteNode,
  onCopyNode,
  onCutNode,
  onPasteNode,
  onReorderNodes,
  onJumpToIndex,
  onCreateUnlockNode,
  clipboardNode,
  query,
  characters,
  projectPath,
}: ScriptRowProps) {
  const ref = useRef<HTMLDivElement>(null);
  const groupNodes = useMemo(
    () => [node, ...(continuationLines ?? [])],
    [continuationLines, node],
  );
  const activeSourceNode =
    groupNodes.find((candidate) => candidate.id === selectedNodeId) ?? node;
  const expandedNode =
    groupNodes.find((candidate) => candidate.id === expandedSourceNodeId) ?? null;

  const [{ isDragging }, drag, preview] = useDrag({
    type: CMD_ITEM,
    item: () => ({ index, id: node.id }),
    canDrag: () => Boolean(onReorderNodes) && !query,
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  });

  const [, drop] = useDrop({
    accept: CMD_ITEM,
    hover: (item: { index: number; id: string }, monitor) => {
      if (!ref.current || !onReorderNodes) return;
      const dragIndex = item.index;
      const hoverIndex = index;
      if (dragIndex === hoverIndex) return;
      const hoverBoundingRect = ref.current.getBoundingClientRect();
      const hoverMiddleY = (hoverBoundingRect.bottom - hoverBoundingRect.top) / 2;
      const clientOffset = monitor.getClientOffset();
      if (!clientOffset) return;
      const hoverClientY = clientOffset.y - hoverBoundingRect.top;
      if (dragIndex < hoverIndex && hoverClientY < hoverMiddleY) return;
      if (dragIndex > hoverIndex && hoverClientY > hoverMiddleY) return;
      onReorderNodes(dragIndex, hoverIndex);
      item.index = hoverIndex;
    },
  });

  drag(drop(ref));
  const canCreateUnlock =
    onCreateUnlockNode
    && ((node.type === 'changeBg'
      && (node.asset || node.content || '').trim()
      && (node.asset || node.content || '').trim() !== 'none')
      || (node.type === 'bgm'
        && (node.asset || node.content || '').trim()
        && (node.asset || node.content || '').trim() !== 'none'));
  const unlockLabel = node.type === 'changeBg' ? '加入CG鉴赏' : '加入BGM鉴赏';

  const isProse = isDialogue || isNarrator;
  const cue = !isProse && !isBranch ? formatInlineCue(node, characters) : null;

  const rowSurfaceClass = selected
    ? 'border-l-2 border-primary bg-primary/8'
    : 'border-l-2 border-transparent hover:bg-surface-container-low/70';

  return (
    <div
      ref={preview}
      data-cmd-card
      data-cmd-index={index}
      data-node-id={node.id}
      className="group relative w-full max-w-3xl"
      style={{ opacity: isDragging ? 0.4 : 1 }}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={ref}
            onClick={(event) => {
              // Menu portals bubble through React but are outside the row.
              if (event.currentTarget.contains(event.target as Node)) onSelectNode(node);
            }}
            className={`grid grid-cols-[5.5rem_minmax(0,1fr)_auto] sm:grid-cols-[6.75rem_minmax(0,1fr)_auto] items-baseline gap-x-4 rounded-lg px-2.5 transition-colors cursor-pointer ${
              isProse ? 'py-2' : 'py-1'
            } ${rowSurfaceClass}`}
          >
            {/* Left column: speaker or subtle staging cue label */}
            <div className="min-w-0 text-right select-none">
              {isDialogue ? (
                <span
                  className={`block truncate text-xs font-semibold ${
                    characterInherited ? 'opacity-60' : ''
                  }`}
                  style={charColor ? { color: charColor } : undefined}
                  title={characterInherited ? '承接上一句说话人' : displayCharacter || undefined}
                >
                  {displayCharacter || '未指定角色'}
                </span>
              ) : isNarrator ? (
                <span className="block truncate text-xs text-muted-foreground/75">旁白</span>
              ) : isBranch ? (
                <span className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-tertiary">
                  <GitBranch className="size-3 shrink-0" />
                  <span>分支</span>
                </span>
              ) : (
                <span className="inline-flex items-center justify-end gap-1 text-[11px] text-muted-foreground/80">
                  <Icon className="size-3 shrink-0 opacity-75" />
                  <span className="truncate">{cue?.label}</span>
                </span>
              )}
            </div>

            {/* Right column: continuous dialogue / narration or lightweight inter-line cue */}
            <div className="min-w-0">
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectNode(node);
                }}
                aria-pressed={selectedNodeId === node.id}
                className="block w-full rounded text-left"
              >
                {isDialogue ? (
                  <span className="text-sm leading-relaxed text-foreground whitespace-pre-wrap">
                    {node.content || '……'}
                  </span>
                ) : isNarrator ? (
                  <span className="text-sm leading-relaxed text-foreground/85 whitespace-pre-wrap">
                    {node.content || '……'}
                  </span>
                ) : isBranch ? (
                  <span className="flex flex-col gap-1 py-0.5 text-xs">
                    {(node.choices?.length
                      ? node.choices
                      : [{ text: getCommandSummary(node), target: '@next' }]
                    ).map((choice, choiceIndex) => (
                      <span
                        key={`${node.id}-${choiceIndex}`}
                        className="flex items-center justify-between gap-3 rounded-md bg-tertiary/8 px-2.5 py-1 text-foreground"
                      >
                        <span className="truncate font-medium">{choice.text}</span>
                        <span className="shrink-0 font-mono-family text-[11px] text-tertiary">
                          → {choice.target}
                        </span>
                      </span>
                    ))}
                  </span>
                ) : isBackground ? (
                  <span className="inline-flex max-w-full items-center gap-2 text-xs text-muted-foreground">
                    <span className="truncate">{cue?.detail}</span>
                    {projectPath && (node.asset || node.content) && (node.asset || node.content) !== 'none' && (
                      <img
                        src={convertFileSrc(
                          `${projectPath}/game/background/${node.asset || node.content}`,
                        )}
                        alt=""
                        className="h-4 w-7 shrink-0 rounded border border-border object-cover"
                      />
                    )}
                  </span>
                ) : (
                  <span className="block truncate text-xs text-muted-foreground">
                    {cue?.detail}
                  </span>
                )}
              </button>

              {(node.voice || node.figureEmotion) && (
                <div className="mt-0.5 flex flex-wrap gap-3 text-[11px] text-muted-foreground/75">
                  {node.voice && <span>语音：{node.voice}</span>}
                  {node.figureEmotion && <span>表情：{node.figureEmotion}</span>}
                </div>
              )}

              {expandedSourceNodeId === node.id && (
                <InlineNodeSourceEditor
                  node={node}
                  onSerializeNode={onSerializeNode}
                  onApplyNodeSource={onApplyNodeSource}
                  onClose={() => onToggleSource(node.id)}
                />
              )}

              {continuationLines && continuationLines.length > 0 && (
                <div className="mt-1 space-y-1">
                  {continuationLines.map((lineNode) => {
                    const lineSelected = selectedNodeId === lineNode.id;
                    const lineSourceExpanded = expandedSourceNodeId === lineNode.id;
                    return (
                      <div key={lineNode.id} className="group/cont">
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            aria-pressed={lineSelected}
                            data-node-id={lineNode.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectNode(lineNode);
                            }}
                            className={`block min-w-0 flex-1 rounded py-0.5 text-left text-sm leading-relaxed whitespace-pre-wrap transition-colors ${
                              lineSelected
                                ? 'font-medium text-primary'
                                : 'text-foreground/90 hover:text-foreground'
                            }`}
                          >
                            {lineNode.content || '……'}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleSource(lineNode.id);
                            }}
                            aria-expanded={lineSourceExpanded}
                            aria-label="续接台词 WebGAL 源码"
                            title="查看或编辑此句 WebGAL 源码"
                            className={`mt-0.5 shrink-0 rounded p-1 transition-all ${
                              lineSourceExpanded
                                ? 'bg-primary/12 text-primary opacity-100'
                                : lineSelected
                                  ? 'text-muted-foreground opacity-100 hover:bg-surface-container hover:text-foreground'
                                  : 'text-muted-foreground opacity-0 group-hover/cont:opacity-100 group-focus-within/cont:opacity-100 hover:bg-surface-container hover:text-foreground'
                            }`}
                          >
                            <Code2 className="size-3" />
                          </button>
                        </div>
                        {lineSourceExpanded && (
                          <InlineNodeSourceEditor
                            node={lineNode}
                            onSerializeNode={onSerializeNode}
                            onApplyNodeSource={onApplyNodeSource}
                            onClose={() => onToggleSource(lineNode.id)}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quiet hover/selected row actions */}
            <div
              className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                selected || Boolean(expandedNode)
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              {onJumpToIndex && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToIndex(index);
                  }}
                  className="rounded p-1 text-muted-foreground hover:bg-surface-container hover:text-primary"
                  title="同步实时画面到此行"
                  aria-label="同步实时画面到此行"
                >
                  <Play className="size-3 fill-current" />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSource(activeSourceNode.id);
                }}
                aria-expanded={expandedSourceNodeId === activeSourceNode.id}
                className={`rounded p-1 transition-colors ${
                  expandedSourceNodeId === activeSourceNode.id
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground hover:bg-surface-container hover:text-foreground'
                }`}
                title="查看或编辑单行 WebGAL 源码"
                aria-label="WebGAL 源码"
              >
                <Code2 className="size-3" />
              </button>
              <button
                type="button"
                ref={onReorderNodes ? drag : undefined}
                onClick={(e) => e.stopPropagation()}
                className="rounded p-1 text-muted-foreground/70 hover:bg-surface-container hover:text-foreground cursor-grab active:cursor-grabbing"
                title="拖拽排序"
                aria-label="拖拽排序"
              >
                <GripVertical className="size-3" />
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    onClick={(e) => e.stopPropagation()}
                    className="rounded p-1 text-muted-foreground/70 hover:bg-surface-container hover:text-foreground"
                    title="更多操作"
                    aria-label="更多操作"
                  >
                    <MoreHorizontal className="size-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem onClick={() => onToggleSource(activeSourceNode.id)}>
                    <Code2 className="h-4 w-4" /> WebGAL 源码
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {onCopyNode && (
                    <DropdownMenuItem onClick={() => onCopyNode(node.id)}>
                      <Copy className="h-4 w-4" /> 复制
                    </DropdownMenuItem>
                  )}
                  {onCutNode && (
                    <DropdownMenuItem onClick={() => onCutNode(node.id)}>
                      <Scissors className="h-4 w-4" /> 剪切
                    </DropdownMenuItem>
                  )}
                  {onPasteNode && (
                    <DropdownMenuItem
                      onClick={() => onPasteNode(index)}
                      disabled={!clipboardNode}
                    >
                      <Clipboard className="h-4 w-4" /> 粘贴到此处
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onInsertNode(node.type, index + 1)}>
                    <Plus className="h-4 w-4" /> 在下方插入
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onInsertNode(node.type, index)}>
                    <ArrowRight className="h-4 w-4 -rotate-180" /> 在上方插入
                  </DropdownMenuItem>
                  {onJumpToIndex && (
                    <DropdownMenuItem onClick={() => onJumpToIndex(index)}>
                      <Play className="h-4 w-4" /> 同步实时画面
                    </DropdownMenuItem>
                  )}
                  {canCreateUnlock && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => onCreateUnlockNode?.(node, index + 1)}>
                        <BookOpen className="h-4 w-4" /> {unlockLabel}
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  {onDeleteNode && (
                    <DropdownMenuItem
                      onClick={() => onDeleteNode(node.id)}
                      className="text-error focus:text-error"
                    >
                      <Trash2 className="h-4 w-4" /> 删除
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-40">
          <ContextMenuItem onClick={() => onToggleSource(activeSourceNode.id)} className="gap-2 text-xs">
            <Code2 className="h-3.5 w-3.5" /> WebGAL 源码
          </ContextMenuItem>
          <ContextMenuSeparator />
          {onCopyNode && (
            <ContextMenuItem onClick={() => onCopyNode(node.id)} className="gap-2 text-xs">
              <Copy className="h-3.5 w-3.5" /> 复制
            </ContextMenuItem>
          )}
          {onCutNode && (
            <ContextMenuItem onClick={() => onCutNode(node.id)} className="gap-2 text-xs">
              <Scissors className="h-3.5 w-3.5" /> 剪切
            </ContextMenuItem>
          )}
          {onPasteNode && (
            <ContextMenuItem
              onClick={() => onPasteNode(index)}
              disabled={!clipboardNode}
              className="gap-2 text-xs"
            >
              <Clipboard className="h-3.5 w-3.5" /> 粘贴到此处
            </ContextMenuItem>
          )}
          {canCreateUnlock && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onCreateUnlockNode?.(node, index + 1)}
                className="gap-2 text-xs"
              >
                <BookOpen className="h-3.5 w-3.5" /> {unlockLabel}
              </ContextMenuItem>
            </>
          )}
          {onDeleteNode && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => onDeleteNode(node.id)}
                className="gap-2 text-xs text-error focus:text-error"
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

export function ScriptCommandStream({
  nodes,
  selectedNode,
  currentSceneName,
  sceneHeaders,
  onSelectNode,
  onInsertNode,
  onDeleteNode,
  onCopyNode,
  onCutNode,
  onPasteNode,
  onReorderNodes,
  onJumpToIndex,
  onCreateUnlockNode,
  onSerializeNode,
  onApplyNodeSource,
  clipboardNode,
  characterColors,
  characters,
  searchQuery,
  previewEntries,
  projectPath,
  displayMode = 'compact',
  revealRequest = null,
}: ScriptCommandStreamProps) {
  const query = searchQuery?.trim().toLowerCase() ?? '';
  const streamRef = useRef<HTMLElement>(null);
  const [showMachineComments, setShowMachineComments] = useState(false);
  const [openingSetupExpanded, setOpeningSetupExpanded] = useState(false);
  const [expandedSourceNodeId, setExpandedSourceNodeId] = useState<string | null>(null);
  const machineCommentCount = useMemo(() => nodes.filter(isMachineComment).length, [nodes]);
  const isCompact = displayMode === 'compact';

  const serializeSingleNode = useCallback(
    async (node: WebGalNode) => {
      if (onSerializeNode) return onSerializeNode(node);
      return serializeScene([node]);
    },
    [onSerializeNode],
  );

  const toggleSourceEditor = useCallback((nodeId: string) => {
    setExpandedSourceNodeId((current) => (current === nodeId ? null : nodeId));
  }, []);

  // Right-click on empty area → paste at the position nearest the cursor.
  const [areaMenu, setAreaMenu] = useState<{ x: number; y: number; atIndex: number } | null>(null);
  useEffect(() => {
    if (!areaMenu) return;
    const close = () => setAreaMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [areaMenu]);

  const areaPasteIndex = useCallback(
    (container: HTMLElement, clientY: number): number => {
      const cards = container.querySelectorAll<HTMLElement>('[data-cmd-card]');
      for (const el of Array.from(cards)) {
        const rect = el.getBoundingClientRect();
        if (clientY < rect.top + rect.height / 2) return Number(el.dataset.cmdIndex) - 1;
      }
      return nodes.length - 1;
    },
    [nodes.length],
  );

  // WebGAL continuation: carry the last explicit speaker forward for display.
  const effectiveSpeakers = useMemo(() => {
    const map = new Map<string, string>();
    let current = '';
    for (const node of nodes) {
      if (node.type !== 'dialogue') continue;
      const own = node.character?.trim();
      if (own) current = own;
      if (current) map.set(node.id, current);
    }
    return map;
  }, [nodes]);

  const { continuationsByHead, absorbedIds } = useMemo(() => {
    const byHead = new Map<string, WebGalNode[]>();
    const absorbed = new Set<string>();
    if (query) return { continuationsByHead: byHead, absorbedIds: absorbed };
    let headId = '';
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type !== 'dialogue') {
        headId = '';
        continue;
      }
      const own = n.character?.trim();
      const prevIsDialogue = i > 0 && nodes[i - 1].type === 'dialogue';
      if (!own && headId && prevIsDialogue) {
        absorbed.add(n.id);
        const arr = byHead.get(headId) ?? [];
        arr.push(n);
        byHead.set(headId, arr);
      } else {
        headId = n.id;
      }
    }
    return { continuationsByHead: byHead, absorbedIds: absorbed };
  }, [nodes, query]);

  const visibleNodes = useMemo<IndexedSceneNode[]>(() => {
    if (query) {
      return nodes
        .map((node, index) => ({ node, index }))
        .filter(({ node }) => {
          if (isMetadataComment(node)) return false;
          const haystack = [node.type, node.character, node.content, node.asset, node.voice]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return haystack.includes(query);
        });
    }
    return nodes
      .map((node, index) => ({ node, index }))
      .filter(
        ({ node }) => !isMetadataComment(node) && (showMachineComments || !isMachineComment(node)),
      );
  }, [nodes, query, showMachineComments]);

  const { setupItems, bodyItems } = useMemo(
    () => (query ? { setupItems: [] as IndexedSceneNode[], bodyItems: visibleNodes } : partitionOpeningSetup(visibleNodes)),
    [query, visibleNodes],
  );

  interface ScriptSection {
    id: string;
    title: string;
    bgNode?: WebGalNode;
    bgAsset?: string;
    firstIndex: number;
    items: IndexedSceneNode[];
    dialogueCount: number;
  }

  const sections = useMemo(() => {
    const list: ScriptSection[] = [];
    let currentSection: ScriptSection = {
      id: 'section-init',
      title: sceneHeaders?.[currentSceneName]?.chapter || '序幕 · 开场',
      firstIndex: bodyItems[0]?.index ?? 0,
      items: [],
      dialogueCount: 0,
    };

    for (let i = 0; i < bodyItems.length; i++) {
      const item = bodyItems[i];
      const { node, index } = item;

      if (node.type === 'changeBg' && i > 0 && currentSection.items.length > 0) {
        let title = '';
        if (index > 0) {
          const prevNode = nodes[index - 1];
          if (
            prevNode
            && prevNode.type === 'comment'
            && !isMetadataComment(prevNode)
            && !isMachineComment(prevNode)
            && prevNode.content?.trim()
          ) {
            title = prevNode.content
              .trim()
              .replace(/^[;；]\s*/, '')
              .replace(/^小节[：:]\s*/, '');
          }
        }
        const bgAsset = (node.asset || node.content || '').trim();
        if (!title && bgAsset && bgAsset !== 'none') {
          const cleanStem = bgAsset.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
          title = `小节 ${list.length + 1} · ${cleanStem}`;
        }
        if (!title) {
          title = `小节 ${list.length + 1}`;
        }

        list.push(currentSection);
        currentSection = {
          id: `section-${node.id}`,
          title,
          bgNode: node,
          bgAsset: bgAsset && bgAsset !== 'none' ? bgAsset : undefined,
          firstIndex: index,
          items: [item],
          dialogueCount: 0,
        };
      } else {
        if (node.type === 'changeBg' && !currentSection.bgNode) {
          currentSection.bgNode = node;
          const bgAsset = (node.asset || node.content || '').trim();
          if (bgAsset && bgAsset !== 'none') {
            currentSection.bgAsset = bgAsset;
            if (currentSection.title === '序幕 · 开场' || !currentSection.title) {
              const cleanStem = bgAsset.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
              currentSection.title = `小节 1 · ${cleanStem}`;
            }
          }
        }
        currentSection.items.push(item);
        if (node.type === 'dialogue') {
          currentSection.dialogueCount += 1;
        }
      }
    }

    if (currentSection.items.length > 0 || (list.length === 0 && setupItems.length === 0)) {
      list.push(currentSection);
    }

    return list;
  }, [bodyItems, nodes, currentSceneName, sceneHeaders, setupItems.length]);

  const hasMultipleSections = sections.length > 1;
  const [collapsedSectionIds, setCollapsedSectionIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setCollapsedSectionIds(new Set());
    setOpeningSetupExpanded(false);
    setExpandedSourceNodeId(null);
  }, [currentSceneName]);

  const toggleSection = useCallback((sectionId: string) => {
    setCollapsedSectionIds((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  }, []);

  const collapseAllSections = useCallback(() => {
    setCollapsedSectionIds(new Set(sections.map((s) => s.id)));
  }, [sections]);

  const expandAllSections = useCallback(() => {
    setCollapsedSectionIds(new Set());
  }, []);

  const selectedNodeId = selectedNode?.id;
  const selectedInOpeningSetup = setupItems.some(({ node }) => node.id === selectedNodeId);
  const selectedSectionId = sections.find((section) =>
    section.items.some(({ node }) => node.id === selectedNodeId),
  )?.id;
  const lastSelectionRef = useRef<{ scene: string; nodeId: string | undefined } | null>(null);

  useEffect(() => {
    const previous = lastSelectionRef.current;
    lastSelectionRef.current = { scene: currentSceneName, nodeId: selectedNodeId };
    if (previous?.scene === currentSceneName && previous.nodeId === selectedNodeId) return;
    if (selectedInOpeningSetup) {
      setOpeningSetupExpanded(true);
      return;
    }
    if (!selectedSectionId) return;
    setCollapsedSectionIds((prev) => {
      if (!prev.has(selectedSectionId)) return prev;
      const next = new Set(prev);
      next.delete(selectedSectionId);
      return next;
    });
  }, [currentSceneName, selectedInOpeningSetup, selectedNodeId, selectedSectionId]);

  const revealToken = revealRequest?.token ?? null;
  useEffect(() => {
    if (!revealRequest) return undefined;
    const frame = requestAnimationFrame(() => {
      const row = streamRef.current?.querySelector(
        `[data-node-id="${CSS.escape(revealRequest.nodeId)}"]`,
      );
      row?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken]);

  const renderItem = ({ node, index }: IndexedSceneNode) => {
    if (absorbedIds.has(node.id)) return null;
    const Icon = commandIconFor(node.type);
    const continuationLines = continuationsByHead.get(node.id);
    const selected =
      selectedNode?.id === node.id
      || (continuationLines?.some((c) => c.id === selectedNode?.id) ?? false);
    const isDialogue = node.type === 'dialogue';
    const isNarrator = node.type === 'narrator';
    const isBackground = node.type === 'changeBg';
    const isBranch = node.type === 'choose';
    const tagLabel = commandLabels[node.type];
    const tagClass = categoryTagClass[getCommandCategory(node.type)];
    const ownChar = node.character?.trim();
    const displayCharacter = isDialogue ? ownChar || effectiveSpeakers.get(node.id) || '' : '';
    const characterInherited = isDialogue && !ownChar && Boolean(displayCharacter);
    const charColor =
      isDialogue && displayCharacter && characterColors?.[displayCharacter]
        ? characterColors[displayCharacter]
        : undefined;

    const rowProps: ScriptRowProps = {
      node,
      index,
      selected,
      Icon,
      tagLabel,
      tagClass,
      isDialogue,
      isNarrator,
      isBackground,
      isBranch,
      charColor,
      displayCharacter,
      characterInherited,
      continuationLines,
      selectedNodeId: selectedNode?.id,
      expandedSourceNodeId,
      onToggleSource: toggleSourceEditor,
      onSerializeNode: serializeSingleNode,
      onApplyNodeSource,
      onSelectNode,
      onInsertNode,
      onDeleteNode,
      onCopyNode,
      onCutNode,
      onPasteNode,
      onReorderNodes,
      onJumpToIndex,
      onCreateUnlockNode,
      clipboardNode,
      query,
      characters,
      projectPath,
    };

    return (
      <Fragment key={node.id}>
        {onInsertNode && <InsertZone atIndex={index} onInsert={onInsertNode} compact={isCompact} />}
        {isCompact ? <ScriptFlowRow {...rowProps} /> : <ScriptCommandCard {...rowProps} />}
      </Fragment>
    );
  };

  return (
    <section
      ref={streamRef}
      aria-label="剧本编辑流"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-container-lowest"
    >
      {!previewEntries && (query || hasMultipleSections || machineCommentCount > 0) && (
        <div className="relative z-10 flex h-10 shrink-0 items-center justify-between border-b border-border bg-surface-container-low/40 px-4 text-xs select-none">
          {query ? (
            <span className="font-semibold text-primary">
              匹配 {visibleNodes.length} / {nodes.length}
            </span>
          ) : (
            <>
              <span className="text-muted-foreground">
                {hasMultipleSections ? `${sections.length} 个段落` : '连续剧本流'}
              </span>
              <div className="flex items-center gap-2">
                {machineCommentCount > 0 && (
                  <button
                    type="button"
                    aria-expanded={showMachineComments}
                    onClick={() => setShowMachineComments((value) => !value)}
                    className="rounded-md border border-border/70 bg-surface-container-lowest px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-surface-container transition-colors cursor-pointer"
                  >
                    本场有 {machineCommentCount} 条制作注释 · {showMachineComments ? '收起' : '展开'}
                  </button>
                )}
                {hasMultipleSections && (
                  <button
                    type="button"
                    onClick={collapsedSectionIds.size > 0 ? expandAllSections : collapseAllSections}
                    className="rounded-md border border-border/70 bg-surface-container-lowest px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-surface-container transition-colors cursor-pointer"
                  >
                    {collapsedSectionIds.size > 0 ? '全部展开' : '全部折叠'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {previewEntries ? (
        <div className="relative z-10 flex flex-1 flex-col overflow-hidden">
          <div className="shrink-0 border-b border-primary/30 bg-primary/10 px-4 py-2 text-center text-xs font-bold text-primary">
            预览模式
          </div>
          <div className="flex-1 overflow-y-auto p-8">
            <div className="mx-auto flex max-w-xl flex-col items-center pb-20">
              {previewEntries.map((entry, index) => (
                <PreviewNodeCard key={`${entry.kind}-${index}`} entry={entry} />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          className="relative z-10 flex-1 overflow-y-auto px-4 py-5 sm:px-7"
          onContextMenu={(e) => {
            if (!clipboardNode || !onPasteNode) return;
            if ((e.target as HTMLElement).closest('[data-cmd-card]')) return;
            e.preventDefault();
            const atIndex = areaPasteIndex(e.currentTarget, e.clientY);
            setAreaMenu({ x: e.clientX, y: e.clientY, atIndex });
          }}
        >
          <div
            className={`mx-auto max-w-3xl ${isCompact ? 'space-y-1 pb-28' : 'space-y-6 pb-40'}`}
          >
            {nodes.length === 0 ? (
              <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-surface-container-low/40 p-8 text-center text-muted-foreground">
                <FileText className="h-9 w-9 opacity-45" />
                <div className="text-sm font-semibold text-foreground">当前场次还没有剧本内容</div>
                <button
                  type="button"
                  onClick={() => onInsertNode('dialogue', 0)}
                  className="rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground shadow-xs"
                >
                  添加第一句台词
                </button>
              </div>
            ) : visibleNodes.length === 0 ? (
              <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-surface-container-low/40 p-6 text-center text-muted-foreground">
                <Search className="h-5 w-5 opacity-45" />
                <div className="text-sm font-medium">没有匹配 &ldquo;{query}&rdquo; 的指令</div>
              </div>
            ) : (
              <>
                {/* Folded opening initialization commands (intro / consecutive setVar) */}
                {setupItems.length > 0 && (
                  <div className="mb-3 rounded-xl border border-border/70 bg-surface-container-low/45">
                    <button
                      type="button"
                      aria-expanded={openingSetupExpanded}
                      onClick={() => setOpeningSetupExpanded((value) => !value)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <SlidersHorizontal className="size-3.5 shrink-0 opacity-75" />
                        <span className="font-medium text-foreground/85">开场初始化</span>
                        <span className="truncate">{summarizeOpeningSetup(setupItems)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[11px]">
                        <span>{openingSetupExpanded ? '收起' : '展开'}</span>
                        <ChevronDown
                          className={`size-3.5 transition-transform duration-150 ${
                            openingSetupExpanded ? '' : '-rotate-90'
                          }`}
                        />
                      </span>
                    </button>
                    {openingSetupExpanded && (
                      <div className="border-t border-border/60 px-1.5 py-1.5 space-y-0.5">
                        {setupItems.map(renderItem)}
                      </div>
                    )}
                  </div>
                )}

                {sections.map((section) => {
                  const isSectionCollapsed =
                    hasMultipleSections && !query && collapsedSectionIds.has(section.id);
                  return (
                    <div key={section.id} className="section-block">
                      {hasMultipleSections && (
                        <div
                          className="group mb-1.5 mt-4 first:mt-0 flex cursor-pointer select-none items-center justify-between border-b border-border/60 px-2 py-1.5 text-xs transition-colors hover:border-primary/40"
                          onClick={query ? undefined : () => toggleSection(section.id)}
                        >
                          <button
                            type="button"
                            disabled={Boolean(query)}
                            aria-expanded={!isSectionCollapsed}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <ChevronDown
                              className={`size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ${
                                isSectionCollapsed ? '-rotate-90' : ''
                              }`}
                            />
                            <span className="truncate font-semibold text-foreground/90">
                              {section.title}
                            </span>
                          </button>
                          <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
                            <span>{section.dialogueCount} 句台词</span>
                            {onJumpToIndex && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onJumpToIndex(section.firstIndex);
                                }}
                                className="flex size-5 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity duration-150 hover:bg-primary/15 hover:text-primary group-hover:opacity-100"
                                title="同步实时画面到本段开头"
                                aria-label={`同步实时画面到${section.title}开头`}
                              >
                                <Play className="ml-0.5 size-2.5 fill-current" />
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {!isSectionCollapsed && (
                        <div className={isCompact ? 'space-y-0.5' : 'space-y-5'}>
                          {section.items.map(renderItem)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}

            {/* Insert zone at end */}
            {onInsertNode && nodes.length > 0 && (
              <InsertZone atIndex={nodes.length} onInsert={onInsertNode} compact={isCompact} />
            )}
          </div>

          {/* Right-click on empty area → paste at the position nearest the cursor */}
          {areaMenu && clipboardNode && onPasteNode && (
            <div
              className="fixed z-50 min-w-[160px] rounded border border-border bg-surface-container-high p-1 shadow-lg"
              style={{ left: areaMenu.x, top: areaMenu.y }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-3 py-1.5 text-xs hover:bg-surface-container-low"
                onClick={() => {
                  onPasteNode(areaMenu.atIndex);
                  setAreaMenu(null);
                }}
              >
                <Clipboard className="h-3.5 w-3.5" />
                粘贴到
                {areaMenu.atIndex < 0
                  ? '开头'
                  : areaMenu.atIndex >= nodes.length - 1
                    ? '末尾'
                    : `第 ${areaMenu.atIndex + 1} 句后`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
