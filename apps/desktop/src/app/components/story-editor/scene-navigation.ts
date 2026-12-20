import { sceneDisplayName, type SceneHeader } from '../../lib/webgal-ipc';
import type { SceneLink } from '../../lib/webgal-types';

export interface SceneTreeItem {
  file: string;
  title: string;
  outline?: string;
}

export interface ChapterSceneGroup {
  id: string;
  chapter: string | null;
  scenes: SceneTreeItem[];
}

export interface SceneRouteEntry {
  scene: string;
  displayName: string;
  kind: SceneLink['kind'];
  label?: string;
  exists: boolean;
}

/**
 * Groups project scenes into a chapter/scene tree while preserving scene order.
 * Scenes without a chapter header are kept together cleanly without inventing
 * artificial chapter names.
 */
export function buildChapterSceneTree(
  scenes: string[],
  sceneHeaders: Record<string, SceneHeader> = {},
): ChapterSceneGroup[] {
  const groups: ChapterSceneGroup[] = [];
  const groupByChapter = new Map<string, ChapterSceneGroup>();
  let ungrouped: ChapterSceneGroup | null = null;

  for (const file of scenes) {
    const header = sceneHeaders[file];
    const chapter = header?.chapter?.trim() || null;
    const item: SceneTreeItem = {
      file,
      title: header?.outline?.trim() || (chapter ? file.replace(/\.txt$/i, '') : sceneDisplayName(file, header)),
      outline: header?.outline?.trim() || undefined,
    };

    if (chapter) {
      let group = groupByChapter.get(chapter);
      if (!group) {
        group = { id: `chapter:${chapter}`, chapter, scenes: [] };
        groupByChapter.set(chapter, group);
        groups.push(group);
      }
      group.scenes.push(item);
    } else {
      if (!ungrouped) {
        ungrouped = { id: 'chapter:__ungrouped__', chapter: null, scenes: [] };
        groups.push(ungrouped);
      }
      ungrouped.scenes.push(item);
    }
  }

  return groups;
}

/**
 * Computes the incoming routes (predecessors) and outgoing routes (branches /
 * jumps) for the active scene from the project scene link map.
 */
export function computeSceneRoutes(
  currentSceneName: string,
  sceneLinkMap: Record<string, SceneLink[]>,
  sceneHeaders: Record<string, SceneHeader> = {},
  knownScenes: string[] = [],
): {
  incoming: SceneRouteEntry[];
  outgoing: SceneRouteEntry[];
} {
  const knownSet = new Set(knownScenes);
  const incoming: SceneRouteEntry[] = [];
  const seenIncoming = new Set<string>();

  for (const [sourceScene, links] of Object.entries(sceneLinkMap)) {
    if (sourceScene === currentSceneName) continue;
    for (const link of links) {
      if (link.target !== currentSceneName) continue;
      const dedupeKey = `${sourceScene}:${link.kind}:${link.label ?? ''}`;
      if (seenIncoming.has(dedupeKey)) continue;
      seenIncoming.add(dedupeKey);
      incoming.push({
        scene: sourceScene,
        displayName: sceneDisplayName(sourceScene, sceneHeaders[sourceScene]),
        kind: link.kind,
        label: link.label,
        exists: knownSet.size === 0 || knownSet.has(sourceScene),
      });
    }
  }

  const outgoing: SceneRouteEntry[] = [];
  const seenOutgoing = new Set<string>();
  for (const link of sceneLinkMap[currentSceneName] ?? []) {
    const dedupeKey = `${link.target}:${link.kind}:${link.label ?? ''}`;
    if (seenOutgoing.has(dedupeKey)) continue;
    seenOutgoing.add(dedupeKey);
    outgoing.push({
      scene: link.target,
      displayName: sceneDisplayName(link.target, sceneHeaders[link.target]),
      kind: link.kind,
      label: link.label,
      exists: knownSet.size === 0 || knownSet.has(link.target),
    });
  }

  return { incoming, outgoing };
}
