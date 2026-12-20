import { useState, type ReactNode } from 'react';
import { BookOpen, Bot, SlidersHorizontal } from 'lucide-react';
import type { Character } from '../../lib/character-types';
import type { SceneHeader } from '../../lib/webgal-ipc';
import type { WebGalNode } from '../../lib/webgal-types';
import { DetailPanel } from '../DetailPanel';
import { getCommandSummary } from './command-presentation';

export type ContextPanelTab = 'staging' | 'memory' | 'rewrite' | 'skills' | 'rehearsal';

const CONTEXT_TABS: ReadonlyArray<{ id: ContextPanelTab; label: string }> = [
  { id: 'staging', label: '立绘与演出' },
  { id: 'memory', label: '故事记忆' },
  { id: 'rewrite', label: '局部改写' },
  { id: 'skills', label: '写作技能' },
  { id: 'rehearsal', label: '角色试戏' },
];

export interface WorkspaceRightPaneProps {
  previewSlot: ReactNode;
  /** When true (e.g. worldline/workflow view with active fullscreen/float preview), keep only the preview slot mounted without occupying sidebar width. */
  previewOnly?: boolean;
  selectedNode: WebGalNode | null;
  onUpdateNode: (updates: Partial<WebGalNode>) => void;
  onDeleteNode: () => void;
  characterNames: string[];
  projectPath?: string;
  characters: Character[];
  projectId?: string;
  scenes: string[];
  sceneHeaders: Record<string, SceneHeader>;
  onOpenMemory?: () => void;
  onOpenAgent?: () => void;
}

export function WorkspaceRightPane({
  previewSlot,
  previewOnly = false,
  selectedNode,
  onUpdateNode,
  onDeleteNode,
  characterNames,
  projectPath,
  characters,
  projectId,
  scenes,
  sceneHeaders,
  onOpenMemory,
  onOpenAgent,
}: WorkspaceRightPaneProps) {
  const [activeTab, setActiveTab] = useState<ContextPanelTab>('staging');

  return (
    <aside
      aria-label="实时画面与演出面板"
      className={
        previewOnly
          ? 'h-0 w-0 shrink-0 overflow-visible border-0'
          : 'flex h-full w-[360px] xl:w-[400px] shrink-0 flex-col border-l border-border bg-surface-container-lowest'
      }
    >
      {/* Upper half: persistent 16:9 live game preview */}
      <div className={previewOnly ? 'contents' : 'shrink-0 border-b border-border'}>
        {previewSlot}
      </div>

      {/* Lower half: single-layer context panel */}
      <div className={previewOnly ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
        <div
          role="tablist"
          aria-label="右栏上下文切页"
          className="flex h-9 shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-border bg-surface-container-low/40 px-2"
        >
          {CONTEXT_TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 border-b-2 px-2 text-xs transition-colors ${
                  selected
                    ? 'border-primary font-semibold text-primary'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {activeTab === 'staging' && (
            selectedNode ? (
              <DetailPanel
                embedded
                node={selectedNode}
                onUpdateNode={onUpdateNode}
                onDeleteNode={onDeleteNode}
                characterNames={characterNames}
                projectPath={projectPath}
                characters={characters}
                projectId={projectId}
                scenes={scenes}
                sceneHeaders={sceneHeaders}
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
                <SlidersHorizontal className="size-5 opacity-45" />
                <p>在中栏选中任意台词或演出行，即可在此调整立绘、背景与演出参数。</p>
              </div>
            )
          )}

          {activeTab === 'memory' && (
            <div className="flex flex-1 flex-col gap-3 p-4 text-xs text-muted-foreground">
              <p className="text-foreground font-medium">故事记忆上下文位</p>
              <p className="leading-relaxed">
                用于承接当前场次相关的角色关系、伏笔与剧情设定，后续将支持在此直接查看与引用。
              </p>
              {onOpenMemory && (
                <div>
                  <button
                    type="button"
                    onClick={onOpenMemory}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-container-low px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-container transition-colors"
                  >
                    <BookOpen className="size-3.5" />
                    <span>打开项目记忆</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'rewrite' && (
            <div className="flex flex-1 flex-col gap-3 p-4 text-xs text-muted-foreground">
              <p className="text-foreground font-medium">局部改写上下文位</p>
              {selectedNode ? (
                <p className="truncate rounded-md bg-surface-container-low px-2.5 py-1.5 text-foreground/85">
                  当前选中：{getCommandSummary(selectedNode)}
                </p>
              ) : (
                <p>选中任意台词后，可针对该句或片段进行定向润色与改写。</p>
              )}
              {onOpenAgent && (
                <div>
                  <button
                    type="button"
                    onClick={onOpenAgent}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-container-low px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-container transition-colors"
                  >
                    <Bot className="size-3.5" />
                    <span>打开 AI 助手</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'skills' && (
            <div className="flex flex-1 flex-col gap-2 p-4 text-xs text-muted-foreground">
              <p className="text-foreground font-medium">写作技能上下文位</p>
              <p className="leading-relaxed">
                预留用于挂载节奏把控、情绪递进与对白风格等剧情写作技能。
              </p>
            </div>
          )}

          {activeTab === 'rehearsal' && (
            <div className="flex flex-1 flex-col gap-2 p-4 text-xs text-muted-foreground">
              <p className="text-foreground font-medium">角色试戏上下文位</p>
              <p className="leading-relaxed">
                预留用于按角色人设与口吻进行对白试戏与语气校准。
              </p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
