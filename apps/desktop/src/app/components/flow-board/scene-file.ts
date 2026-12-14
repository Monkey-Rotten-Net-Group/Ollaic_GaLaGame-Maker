/**
 * Reads a scene file the way the review surfaces need it: the parsed nodes the
 * author reads, and whether the file on disk is still the author's own save.
 */

import { getScenePath, parseScene, readFileText } from '../../lib/webgal-ipc';
import { isHandSavedScene } from '../../lib/scene-hand-edits';
import type { WebGalNode } from '../../lib/webgal-types';

export interface SceneFileState {
  text: string;
  nodes: WebGalNode[];
  handSaved: boolean;
}

export async function readSceneFile(projectPath: string, file: string): Promise<SceneFileState> {
  const text = await readFileText(await getScenePath(projectPath, file));
  const nodes: unknown = await parseScene(text);
  if (!Array.isArray(nodes)) throw new Error('场景文件无法解析');
  return { text, nodes, handSaved: isHandSavedScene(projectPath, file, text) };
}

/** Whether a rerun would overwrite a scene the author saved by hand. */
export async function isHandSavedSceneFile(projectPath: string, file: string): Promise<boolean> {
  try {
    const text = await readFileText(await getScenePath(projectPath, file));
    return isHandSavedScene(projectPath, file, text);
  } catch {
    return false;
  }
}
