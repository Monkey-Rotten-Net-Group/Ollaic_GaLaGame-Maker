import type { WebGalNode } from '../../lib/webgal-types';

export interface EditSceneLineDeps {
  projectPath: string | null | undefined;
  currentSceneName: string;
  isCurrentSceneDirty: () => boolean;
  saveCurrentScene: () => Promise<boolean>;
  getScenePath: (projectPath: string, sceneFile: string) => Promise<string>;
  loadScene: (scenePath: string) => Promise<WebGalNode[]>;
  saveScene: (scenePath: string, nodes: WebGalNode[]) => Promise<void>;
  markHandSaved: (sceneFile: string) => Promise<void>;
  serializeScene: (nodes: WebGalNode[]) => Promise<string>;
  onCurrentSceneUpdated: (nodes: WebGalNode[], scriptSource: string) => void;
}

/**
 * Edit one dialogue or narrator line in a scene file, saving pending edits in
 * the active scene first and throwing if saving or writing fails so callers can
 * preserve user drafts.
 */
export async function editSceneLineInProject(
  deps: EditSceneLineDeps,
  sceneFile: string,
  nodeIndex: number,
  text: string,
): Promise<void> {
  if (!deps.projectPath) {
    throw new Error('项目路径不可用');
  }
  if (sceneFile === deps.currentSceneName && deps.isCurrentSceneDirty()) {
    const saved = await deps.saveCurrentScene();
    if (!saved) {
      throw new Error('保存当前场景未保存修改失败，已取消本次编辑');
    }
  }
  const scenePath = await deps.getScenePath(deps.projectPath, sceneFile);
  const loaded = await deps.loadScene(scenePath);
  const target = loaded[nodeIndex];
  if (!target || (target.type !== 'dialogue' && target.type !== 'narrator')) {
    throw new Error('目标剧本行不存在或不可编辑');
  }
  const next = loaded.map((node, index) =>
    index === nodeIndex ? { ...node, content: text } : node,
  );
  await deps.saveScene(scenePath, next);
  await deps.markHandSaved(sceneFile);
  if (sceneFile === deps.currentSceneName) {
    deps.onCurrentSceneUpdated(next, await deps.serializeScene(next));
  }
}
