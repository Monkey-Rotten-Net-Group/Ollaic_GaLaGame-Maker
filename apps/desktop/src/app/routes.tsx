import { createHashRouter } from 'react-router';
import {
  loadAssetManager,
  loadFlowBoardPage,
  loadProjectHome,
  loadProjectMemoryPage,
  loadStoryEditor,
} from './lib/route-preload';

export const router = createHashRouter([
  {
    path: '/',
    lazy: async () => {
      const { ProjectHome } = await loadProjectHome();
      return { Component: ProjectHome };
    },
  },
  {
    path: '/flow/:projectId',
    lazy: async () => {
      const { FlowBoardPage } = await loadFlowBoardPage();
      return { Component: FlowBoardPage };
    },
  },
  {
    path: '/editor/:projectId',
    lazy: async () => {
      const { StoryEditor } = await loadStoryEditor();
      return { Component: StoryEditor };
    },
  },
  {
    path: '/editor/:projectId/memory',
    lazy: async () => {
      const { ProjectMemoryPage } = await loadProjectMemoryPage();
      return { Component: ProjectMemoryPage };
    },
  },
  {
    path: '/editor/:projectId/assets',
    lazy: async () => {
      const { AssetManager } = await loadAssetManager();
      return { Component: AssetManager };
    },
  },
]);
