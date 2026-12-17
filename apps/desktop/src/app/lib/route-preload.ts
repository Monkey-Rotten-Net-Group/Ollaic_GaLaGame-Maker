export const loadProjectHome = () => import('../components/ProjectHome');
export const loadFlowBoardPage = () => import('../components/FlowBoardPage');
export const loadStoryEditor = () => import('../components/StoryEditor');
export const loadProjectMemoryPage = () => import('../components/ProjectMemoryPage');
export const loadAssetManager = () => import('../components/AssetManager');

function preloadChunk(loader: () => Promise<unknown>): void {
  if (import.meta.env.MODE === 'test') return;
  void loader().catch(() => {
    // Route navigation will retry and report any real chunk load failure.
  });
}

export function preloadStoryEditor(): void {
  preloadChunk(loadStoryEditor);
}

export function preloadAssetManager(): void {
  preloadChunk(loadAssetManager);
}

export function preloadProjectMemory(): void {
  preloadChunk(loadProjectMemoryPage);
}
