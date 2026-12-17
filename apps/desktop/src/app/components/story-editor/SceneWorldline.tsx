import { useEffect, useState } from 'react';
import {
  ArrowRight, BookOpen, FileText, FolderOpen, GitBranch, Play, Plus, Trash2, ZoomIn, ZoomOut,
} from 'lucide-react';
import type { SceneHeader } from '../../lib/webgal-ipc';
import type { SceneLink, WebGalNode } from '../../lib/webgal-types';
import { isMachineComment, isMetadataComment } from '../../lib/webgal-types';
import { SceneGraph } from '../SceneGraph';
import { commandIconFor, commandToneFor, getCommandSummary } from './command-presentation';

function useIndexNodes(nodes: WebGalNode[]) {
  const [showMachineComments, setShowMachineComments] = useState(false);
  const machineCommentCount = nodes.filter(isMachineComment).length;
  const visibleNodes = nodes.filter(
    (node) => !isMetadataComment(node) && (node.type !== 'comment' || node.content?.trim()) && (showMachineComments || !isMachineComment(node)),
  );
  return {
    visibleNodes,
    machineCommentCount,
    showMachineComments,
    toggleMachineComments: () => setShowMachineComments((value) => !value),
  };
}

function MachineCommentToggle({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="rounded px-1.5 py-0.5 font-mono-family text-[10px] text-muted-foreground transition-colors hover:bg-surface-container-high hover:text-foreground"
    >
      本场有 {count} 条制作注释 · {open ? '收起' : '展开'}
    </button>
  );
}

interface SceneWorldlinePanelProps {
  scenes: string[];
  currentSceneName: string;
  sceneHeaders: Record<string, SceneHeader>;
  sceneLinkMap: Record<string, SceneLink[]>;
  nodes: WebGalNode[];
  selectedNode: WebGalNode | null;
  onSelectNode: (node: WebGalNode) => void;
  onOpenScene: (sceneName: string) => void;
  onOpenSceneManager?: () => void;
  characterColors?: Record<string, string>;
  onDeleteNode?: (nodeId: string) => void;
  onJumpToIndex?: (index: number) => void;
}

interface FullScreenWorldlineProps {
  scenes: string[];
  currentSceneName: string;
  sceneHeaders: Record<string, SceneHeader>;
  sceneLinkMap: Record<string, SceneLink[]>;
  nodes: WebGalNode[];
  selectedNode: WebGalNode | null;
  onSelectNode: (node: WebGalNode) => void;
  onOpenScene: (sceneName: string) => void;
  onClose: () => void;
  characterColors?: Record<string, string>;
  onNewScene?: () => void;
  onDeleteScene?: (sceneName: string) => void;
  onRenameScene?: (sceneName: string) => void;
  onOpenSceneManager?: () => void;
  onDeleteNode?: (nodeId: string) => void;
  onJumpToIndex?: (index: number) => void;
  active?: boolean;
}

export function FullScreenWorldline({
  scenes,
  currentSceneName,
  sceneHeaders,
  sceneLinkMap,
  nodes,
  selectedNode,
  onSelectNode,
  onOpenScene,
  onClose,
  characterColors,
  onNewScene,
  onDeleteScene,
  onRenameScene,
  onOpenSceneManager,
  onDeleteNode,
  onJumpToIndex,
  active = true,
}: FullScreenWorldlineProps) {
  const { visibleNodes, machineCommentCount, showMachineComments, toggleMachineComments } = useIndexNodes(nodes);
  const [ctxMenu, setCtxMenu] = useState<{ sceneName: string; x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);

  // Close context menu when view deactivates or user clicks outside
  useEffect(() => {
    if (!active) {
      setCtxMenu(null);
      return;
    }
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [active, ctxMenu]);

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      if (ctxMenu) setCtxMenu(null);
      else onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, onClose, ctxMenu]);

  return (
    <div className="flex h-full flex-col bg-surface-container-lowest">
      {/* Header bar */}
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between border-b border-border bg-surface-container-low px-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 rounded-full px-3 py-1 text-sm text-on-surface-variant hover:bg-surface-container-high hover:text-foreground transition-colors"
            aria-label="返回编辑器"
          >
            <ArrowRight className="h-4 w-4 rotate-180" />
            返回编辑器
          </button>
          <div className="h-5 w-px bg-border/60" />
          <span className="flex items-center gap-2 font-mono-family text-xs font-semibold uppercase tracking-widest text-on-surface-variant">
            <GitBranch className="h-4 w-4 text-primary" /> 场景关系图
          </span>
          <span className="rounded-full bg-secondary/10 px-2.5 py-0.5 font-mono text-[10px] text-primary">
            {scenes.length} 场景
          </span>
          {onNewScene && (
            <button
              type="button"
              onClick={onNewScene}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-on-surface-variant hover:bg-surface-container-high hover:text-primary transition-colors"
              title="新建场景"
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
          )}
          {onOpenSceneManager && (
            <button
              type="button"
              onClick={onOpenSceneManager}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-on-surface-variant hover:bg-surface-container-high hover:text-foreground transition-colors"
              title="场景管理"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              管理
            </button>
          )}
        </div>
        <div role="group" aria-label="场景图缩放" className="flex shrink-0 items-center gap-1 py-2">
          <button
            type="button"
            onClick={() => setZoom((value) => Math.max(0.5, +(value - 0.15).toFixed(2)))}
            disabled={zoom <= 0.5}
            className="ollaic-icon-button h-7 w-7 disabled:opacity-40"
            aria-label="缩小视图"
            title="缩小场景图"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="rounded-full px-2 py-0.5 font-mono text-xs text-muted-foreground hover:bg-surface-container-high hover:text-foreground"
            aria-label="重置缩放"
            title="重置缩放（100%）"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((value) => Math.min(2, +(value + 0.15).toFixed(2)))}
            disabled={zoom >= 2}
            className="ollaic-icon-button h-7 w-7 disabled:opacity-40"
            aria-label="放大视图"
            title="放大场景图"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Static relationship graph (non-draggable) */}
        <div role="region" aria-label="场景图画布" className="relative min-w-0 flex-1 overflow-auto bg-surface-container-low">
          <div className="absolute inset-0 opacity-60 flow-grid pointer-events-none" />
          <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top left', transition: 'transform 100ms ease-out' }} className="w-full">
            <SceneGraph
              scenes={scenes}
              currentSceneName={currentSceneName}
              sceneLinkMap={sceneLinkMap}
              sceneHeaders={sceneHeaders}
              onSwitchScene={onOpenScene}
              onNodeContextMenu={(name, e) => setCtxMenu({ sceneName: name, x: e.clientX, y: e.clientY })}
              graphWidth={480}
              className="relative z-10 w-full px-8 py-8"
            />
          </div>

          {/* Right-click context menu on nodes */}
          {ctxMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setCtxMenu(null)} />
              <div
                className="fixed z-50 min-w-[160px] rounded-2xl border border-border bg-popover p-1.5 shadow-[0_12px_32px_-8px_rgba(29,27,34,0.14),0_4px_12px_-2px_rgba(29,27,34,0.06)] backdrop-blur-xl"
                style={{ left: ctxMenu.x, top: ctxMenu.y }}
              >
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-xs hover:bg-surface-container-low"
                onClick={() => { onOpenScene(ctxMenu.sceneName); setCtxMenu(null); }}
              >
                <BookOpen className="h-3.5 w-3.5" />
                切换到此场景
              </button>
              {onRenameScene && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-xs hover:bg-surface-container-low"
                  onClick={() => { onRenameScene(ctxMenu.sceneName); setCtxMenu(null); }}
                >
                  <FileText className="h-3.5 w-3.5" />
                  重命名
                </button>
              )}
              {onDeleteScene && ctxMenu.sceneName !== currentSceneName && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-xs text-error hover:bg-error/10"
                  onClick={() => { onDeleteScene(ctxMenu.sceneName); setCtxMenu(null); }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除场景
                </button>
              )}
              <div className="my-1 h-px bg-border/50" />
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-xs text-muted-foreground hover:bg-surface-container-low"
                onClick={() => setCtxMenu(null)}
              >
                关闭
              </button>
            </div>
            </>
          )}
        </div>

        {/* Right sidebar: node index */}
        <div className="hidden w-60 shrink-0 flex-col border-l xl:flex border-border bg-surface-container-lowest">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-3">
            <span className="font-mono-family text-[10px] font-semibold uppercase tracking-widest text-on-surface-variant">当前场景索引</span>
            <span className="flex items-center gap-1">
              <MachineCommentToggle count={machineCommentCount} open={showMachineComments} onToggle={toggleMachineComments} />
              <span className="font-mono-family text-[10px] text-muted-foreground">{visibleNodes.length}</span>
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {visibleNodes.map((node) => {
              const Icon = commandIconFor(node.type);
              const sel = selectedNode?.id === node.id;
              const charColor = node.type === 'dialogue' && node.character && characterColors?.[node.character]
                ? characterColors[node.character]
                : undefined;
              const nodeIndex = nodes.indexOf(node);
              return (
                <div
                  key={node.id}
                  className="group flex items-start border-l-2 transition-colors hover:bg-surface-container-low"
                  style={{ borderColor: sel ? 'var(--color-primary)' : 'transparent' }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectNode(node)}
                    className={`flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left ${sel ? 'bg-surface-container-low' : ''}`}
                  >
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${commandToneFor(node.type)}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono-family text-[10px] text-muted-foreground">{nodeIndex + 1} {node.type}</span>
                      <span className="block truncate text-xs text-on-surface">{getCommandSummary(node)}</span>
                    </span>
                    {charColor && (
                      <span className="ml-auto mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: charColor }} />
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 pr-1 pt-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    {onJumpToIndex && (
                      <button
                        type="button"
                        onClick={() => onJumpToIndex(nodeIndex)}
                        className="rounded p-1 text-muted-foreground hover:text-primary hover:bg-primary/10"
                        title="运行到此处"
                        aria-label="运行到此处"
                      >
                        <Play className="h-3 w-3" />
                      </button>
                    )}
                    {onDeleteNode && (
                      <button
                        type="button"
                        onClick={() => onDeleteNode(node.id)}
                        className="rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        title="删除"
                        aria-label="删除节点"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SceneWorldlinePanel({
  scenes,
  currentSceneName,
  sceneHeaders,
  sceneLinkMap,
  nodes,
  selectedNode,
  onSelectNode,
  onOpenScene,
  onOpenSceneManager,
  characterColors,
  onDeleteNode,
  onJumpToIndex,
}: SceneWorldlinePanelProps) {
  const { visibleNodes, machineCommentCount, showMachineComments, toggleMachineComments } = useIndexNodes(nodes);

  return (
    <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-surface-container-lowest">
      <div className="flex h-10 items-center justify-between border-b border-border px-3">
        <span className="flex items-center gap-1.5 font-mono-family text-[10px] font-semibold uppercase tracking-widest text-on-surface-variant">
          <GitBranch className="h-3 w-3 text-primary" /> 场景关系图
        </span>
        {onOpenSceneManager && (
          <button
            type="button"
            onClick={onOpenSceneManager}
            className="ollaic-icon-button h-6 w-6"
            aria-label="场景管理"
            title="场景管理"
          >
            <FolderOpen className="h-3 w-3" />
          </button>
        )}
      </div>

      <SceneGraph
        scenes={scenes}
        currentSceneName={currentSceneName}
        sceneLinkMap={sceneLinkMap}
        sceneHeaders={sceneHeaders}
        onSwitchScene={onOpenScene}
        fitToWidth={false}
        className="h-72 shrink-0 border-b border-border bg-surface-container-low p-2"
      />

      <div className="flex h-10 items-center justify-between border-b border-border px-3">
        <span className="font-mono-family text-[10px] font-semibold uppercase tracking-widest text-on-surface-variant">当前场景索引</span>
        <span className="flex items-center gap-1">
          <MachineCommentToggle count={machineCommentCount} open={showMachineComments} onToggle={toggleMachineComments} />
          <span className="font-mono-family text-[10px] text-muted-foreground">{visibleNodes.length}</span>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {visibleNodes.map((node) => {
          const Icon = commandIconFor(node.type);
          const selected = selectedNode?.id === node.id;
          const charColor = node.type === 'dialogue' && node.character && characterColors?.[node.character]
            ? characterColors[node.character]
            : undefined;
          const nodeIndex = nodes.indexOf(node);
          return (
            <div
              key={node.id}
              className="group flex items-start border-l-2 transition-colors hover:bg-surface-container-low"
              style={{ borderColor: selected ? 'var(--color-primary)' : 'transparent' }}
            >
              <button
                type="button"
                onClick={() => onSelectNode(node)}
                className={`flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left ${
                  selected ? 'bg-surface-container-low' : ''
                }`}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${commandToneFor(node.type)}`} />
                <span className="min-w-0 flex-1">
                  <span className="block font-mono-family text-[10px] text-muted-foreground">{nodeIndex + 1} {node.type}</span>
                  <span className="block truncate text-xs text-on-surface">{getCommandSummary(node)}</span>
                </span>
                {charColor && (
                  <span className="ml-auto mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: charColor }} />
                )}
              </button>
              <div className="flex shrink-0 items-center gap-0.5 pr-1 pt-2 opacity-0 group-hover:opacity-100 transition-opacity">
                {onJumpToIndex && (
                  <button
                    type="button"
                    onClick={() => onJumpToIndex(nodeIndex)}
                    className="rounded p-1 text-muted-foreground hover:text-primary hover:bg-primary/10"
                    title="运行到此处"
                    aria-label="运行到此处"
                  >
                    <Play className="h-3 w-3" />
                  </button>
                )}
                {onDeleteNode && (
                  <button
                    type="button"
                    onClick={() => onDeleteNode(node.id)}
                    className="rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    title="删除"
                    aria-label="删除节点"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
