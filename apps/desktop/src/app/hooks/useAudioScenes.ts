import { useEffect, useState } from 'react';
import { getScenePath, loadScene, openProject } from '../lib/webgal-ipc';
import type { WebGalNode } from '../lib/webgal-types';

interface AudioScene {
  sceneName: string;
  nodes: WebGalNode[];
}

const EMPTY_SCENES: AudioScene[] = [];

export function useAudioScenes(
  projectPath: string,
  category: string | null,
  revision: number,
  onError: (message: string) => void,
) {
  const [snapshot, setSnapshot] = useState<{
    projectPath: string;
    category: string | null;
    revision: number;
    scenes: AudioScene[];
  }>();

  useEffect(() => {
    setSnapshot(undefined);
    if (!projectPath || !category) return;
    let cancelled = false;
    async function scan() {
      const project = await openProject(projectPath);
      const result: AudioScene[] = [];
      for (const sceneName of project.scenes) {
        if (cancelled) return;
        const path = await getScenePath(projectPath, sceneName);
        if (cancelled) return;
        result.push({ sceneName, nodes: await loadScene(path) });
      }
      if (!cancelled) setSnapshot({ projectPath, category, revision, scenes: result });
    }
    scan().catch((error) => {
      if (!cancelled) onError(String(error));
    });
    return () => {
      cancelled = true;
    };
  }, [projectPath, category, revision, onError]);

  return snapshot?.projectPath === projectPath &&
    snapshot.category === category &&
    snapshot.revision === revision
    ? snapshot.scenes
    : EMPTY_SCENES;
}
