import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  FileText,
  FolderOpen,
  GitBranch,
  Plus,
} from 'lucide-react';
import type { SceneHeader } from '../../lib/webgal-ipc';
import type { SceneLink } from '../../lib/webgal-types';
import {
  buildChapterSceneTree,
  computeSceneRoutes,
  type SceneRouteEntry,
} from './scene-navigation';

export interface SceneNavigationPaneProps {
  scenes: string[];
  currentSceneName: string;
  sceneHeaders: Record<string, SceneHeader>;
  sceneLinkMap: Record<string, SceneLink[]>;
  disabled?: boolean;
  onSelectScene: (sceneName: string) => void;
  onNewScene?: () => void;
  onOpenSceneManager?: () => void;
}

function routeKindLabel(kind: SceneRouteEntry['kind']): string {
  switch (kind) {
    case 'choose':
      return '分支';
    case 'call':
      return '调用';
    default:
      return '衔接';
  }
}

export function SceneNavigationPane({
  scenes,
  currentSceneName,
  sceneHeaders,
  sceneLinkMap,
  disabled = false,
  onSelectScene,
  onNewScene,
  onOpenSceneManager,
}: SceneNavigationPaneProps) {
  const [collapsedChapters, setCollapsedChapters] = useState<Set<string>>(new Set());

  const chapterGroups = useMemo(
    () => buildChapterSceneTree(scenes, sceneHeaders),
    [scenes, sceneHeaders],
  );

  const { incoming, outgoing } = useMemo(
    () => computeSceneRoutes(currentSceneName, sceneLinkMap, sceneHeaders, scenes),
    [currentSceneName, sceneLinkMap, sceneHeaders, scenes],
  );

  const hasNamedChapters = chapterGroups.some((group) => group.chapter !== null);

  const toggleChapter = (chapterId: string) => {
    setCollapsedChapters((prev) => {
      const next = new Set(prev);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  };

  return (
    <aside
      aria-label="章节与场次导航"
      className="flex h-full w-56 xl:w-64 shrink-0 flex-col border-r border-border bg-surface-container-lowest"
    >
      {/* Chapter & scene tree */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-3">
        <span className="text-xs font-semibold text-foreground">章节与场次</span>
        <div className="flex items-center gap-1">
          {onNewScene && (
            <button
              type="button"
              disabled={disabled}
              onClick={onNewScene}
              className="ollaic-icon-button h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-40"
              aria-label="新建场次"
              title="新建场次"
            >
              <Plus className="size-3.5" />
            </button>
          )}
          {onOpenSceneManager && (
            <button
              type="button"
              disabled={disabled}
              onClick={onOpenSceneManager}
              className="ollaic-icon-button h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-40"
              aria-label="管理场次"
              title="管理场次与章节信息"
            >
              <FolderOpen className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {scenes.length === 0 ? (
          <p className="px-2 py-4 text-xs text-muted-foreground">暂无场次文件</p>
        ) : (
          <div className="space-y-2">
            {chapterGroups.map((group) => {
              const showGroupHeader = hasNamedChapters;
              const isCollapsed = showGroupHeader && collapsedChapters.has(group.id);
              const groupLabel = group.chapter ?? '未分章';

              return (
                <div key={group.id}>
                  {showGroupHeader && (
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleChapter(group.id)}
                      className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-semibold text-muted-foreground hover:bg-surface-container-low hover:text-foreground transition-colors"
                    >
                      <ChevronDown
                        className={`size-3 shrink-0 transition-transform duration-150 ${
                          isCollapsed ? '-rotate-90' : ''
                        }`}
                      />
                      <span className="truncate">{groupLabel}</span>
                      <span className="ml-auto text-[11px] font-normal opacity-70">
                        {group.scenes.length}
                      </span>
                    </button>
                  )}

                  {!isCollapsed && (
                    <ul className={showGroupHeader ? 'mt-0.5 space-y-0.5 pl-2' : 'space-y-0.5'}>
                      {group.scenes.map((scene) => {
                        const active = scene.file === currentSceneName;
                        const showFilename = scene.title !== scene.file;
                        return (
                          <li key={scene.file}>
                            <button
                              type="button"
                              disabled={disabled}
                              aria-current={active ? 'page' : undefined}
                              onClick={() => onSelectScene(scene.file)}
                              className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors disabled:opacity-50 ${
                                active
                                  ? 'bg-primary/10 font-semibold text-primary'
                                  : 'text-foreground/85 hover:bg-surface-container-low hover:text-foreground'
                              }`}
                            >
                              <FileText
                                className={`mt-0.5 size-3.5 shrink-0 ${
                                  active ? 'text-primary' : 'text-muted-foreground/70'
                                }`}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate">{scene.title}</span>
                                {showFilename && (
                                  <span className="block truncate font-mono-family text-[10px] font-normal text-muted-foreground">
                                    {scene.file}
                                  </span>
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Current scene incoming & outgoing routes */}
      <section
        aria-label="本场路线"
        className="shrink-0 border-t border-border bg-surface-container-low/40 px-3 py-2.5"
      >
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <GitBranch className="size-3.5 text-primary" />
          <span>本场路线</span>
        </div>

        <div className="space-y-2.5 text-xs">
          <div>
            <div className="mb-1 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <ArrowDownLeft className="size-3" />
              <span>前置来路</span>
            </div>
            {incoming.length === 0 ? (
              <p className="pl-4 text-[11px] text-muted-foreground/80">无前置来路</p>
            ) : (
              <ul className="space-y-1">
                {incoming.map((entry) => (
                  <li key={`in-${entry.scene}-${entry.kind}-${entry.label ?? ''}`}>
                    <button
                      type="button"
                      disabled={disabled || !entry.exists}
                      onClick={() => onSelectScene(entry.scene)}
                      className="flex w-full flex-col rounded-md px-2 py-1 text-left hover:bg-surface-container transition-colors disabled:opacity-50"
                      title={entry.scene}
                    >
                      <span className="truncate font-medium text-foreground">
                        {entry.displayName}
                      </span>
                      <span className="truncate text-[10px] text-muted-foreground">
                        {entry.label ? `选项：${entry.label}` : routeKindLabel(entry.kind)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <div className="mb-1 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <ArrowUpRight className="size-3" />
              <span>本场分支出口</span>
            </div>
            {outgoing.length === 0 ? (
              <p className="pl-4 text-[11px] text-muted-foreground/80">暂无分支出口</p>
            ) : (
              <ul className="space-y-1">
                {outgoing.map((entry) => (
                  <li key={`out-${entry.scene}-${entry.kind}-${entry.label ?? ''}`}>
                    <button
                      type="button"
                      disabled={disabled || !entry.exists}
                      onClick={() => onSelectScene(entry.scene)}
                      className="flex w-full flex-col rounded-md px-2 py-1 text-left hover:bg-surface-container transition-colors disabled:opacity-50"
                      title={entry.exists ? entry.scene : `未找到场次文件：${entry.scene}`}
                    >
                      <span className="truncate font-medium text-foreground">
                        {entry.label ? entry.label : entry.displayName}
                      </span>
                      <span className="truncate text-[10px] text-muted-foreground">
                        {entry.label
                          ? `→ ${entry.displayName}${entry.exists ? '' : '（未创建）'}`
                          : `${routeKindLabel(entry.kind)}${entry.exists ? '' : '（未创建）'}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </aside>
  );
}
