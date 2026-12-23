import { useCallback, useEffect, useState } from 'react';
import { getScenePath, loadScene, openProject } from '../lib/webgal-ipc';
import type { WebGalNode } from '../lib/webgal-types';
import { indexAudioScene, type AudioScene } from '../lib/audio-scenes';

const EMPTY_SCENES: AudioScene[] = [];
const MAX_READERS = 4;

export function useAudioScenes(
  projectPath: string,
  enabled: boolean,
  revision: number,
  onError: (message: string) => void,
) {
  const [snapshot, setSnapshot] = useState<{
    projectPath: string;
    revision: number;
    scenes: AudioScene[];
  }>();

  useEffect(() => {
    setSnapshot(undefined);
    if (!projectPath || !enabled) return;
    let cancelled = false;
    async function scan() {
      const project = await openProject(projectPath);
      const result: AudioScene[] = [];
      let cursor = 0;
      async function reader() {
        while (!cancelled && cursor < project.scenes.length) {
          const index = cursor++;
          const name = project.scenes[index];
          const path = await getScenePath(projectPath, name);
          if (cancelled) return;
          result[index] = indexAudioScene(name, await loadScene(path));
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(MAX_READERS, project.scenes.length) }, reader),
      );
      if (!cancelled) setSnapshot({ projectPath, revision, scenes: result });
    }
    scan().catch((error) => {
      if (!cancelled) onError(String(error));
      cancelled = true;
    });
    return () => {
      cancelled = true;
    };
  }, [projectPath, enabled, revision, onError]);

  const updateScene = useCallback(
    (name: string, nodes: WebGalNode[]) => {
      const next = indexAudioScene(name, nodes);
      setSnapshot((current) =>
        current?.projectPath === projectPath && current.revision === revision
          ? {
              ...current,
              scenes: current.scenes.map((scene) => (scene.sceneName === name ? next : scene)),
            }
          : current,
      );
    },
    [projectPath, revision],
  );
  const scenes =
    enabled && snapshot?.projectPath === projectPath && snapshot.revision === revision
      ? snapshot.scenes
      : EMPTY_SCENES;
  return { scenes, updateScene };
}
