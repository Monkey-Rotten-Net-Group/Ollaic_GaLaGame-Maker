import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WebGalNode } from '../../lib/webgal-types';
import { useSceneGraphIndex } from './useSceneGraphIndex';

let oldTextResolver: (value: string) => void;
const pendingOldText = new Promise<string>((resolve) => {
  oldTextResolver = resolve;
});

vi.mock('../../lib/webgal-ipc', () => ({
  getScenePath: vi.fn(async (projectPath: string) => projectPath),
  loadScene: vi.fn(async (scenePath: string) => []),
  parseSceneHeader: vi.fn((text: string) => ({ chapter: text })),
  readFileText: vi.fn((scenePath: string) =>
    scenePath === 'old-project' ? pendingOldText : Promise.resolve(scenePath),
  ),
}));

describe('useSceneGraphIndex', () => {
  it('tracks unsaved links for the current scene', () => {
    const { result, rerender } = renderHook(
      ({ nodes }) => useSceneGraphIndex('start.txt', nodes),
      { initialProps: { nodes: [] as WebGalNode[] } },
    );
    const changed = [{
      id: '1',
      type: 'changeScene',
      content: 'chapter_02.txt',
      targetScene: 'chapter_02.txt',
    }] as WebGalNode[];

    act(() => rerender({ nodes: changed }));
    expect(result.current.links['start.txt']).toEqual([
      { kind: 'change', target: 'chapter_02.txt' },
    ]);
  });

  it('does not let an older refresh overwrite the latest project', async () => {
    const { result } = renderHook(() => useSceneGraphIndex('start.txt', []));

    let oldRefresh: Promise<void> | undefined;
    await act(async () => {
      oldRefresh = result.current.refresh('old-project', ['start.txt']);
      await result.current.refresh('new-project', ['start.txt']);
    });

    expect(result.current.headers['start.txt']).toEqual({ chapter: 'new-project' });

    await act(async () => {
      oldTextResolver('old-project');
      await oldRefresh;
    });

    expect(result.current.headers['start.txt']).toEqual({ chapter: 'new-project' });
  });
});
