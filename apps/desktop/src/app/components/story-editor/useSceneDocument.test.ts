import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebGalNode } from '../../lib/webgal-types';
import { parseScene, serializeScene } from '../../lib/webgal-ipc';
import { useSceneDocument } from './useSceneDocument';

vi.mock('../../lib/webgal-ipc', () => ({
  parseScene: vi.fn(),
  serializeScene: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(serializeScene).mockResolvedValue('');
});

describe('useSceneDocument', () => {
  it('keeps edits and undo history behind the document interface', () => {
    const { result } = renderHook(() => useSceneDocument());

    act(() => result.current.insertNode('narrator', 0));
    expect(result.current.nodes).toHaveLength(1);
    expect(result.current.dirty).toBe(true);
    expect(result.current.selectedNode?.type).toBe('narrator');

    act(() => result.current.undo());
    expect(result.current.nodes).toEqual([]);
    expect(result.current.selectedNode).toBeNull();
  });
  it('inserts and replaces parsed snippets with unique ids and independent undo steps', () => {
    const { result } = renderHook(() => useSceneDocument());
    const first = {
      id: '1',
      type: 'narrator' as const,
      content: 'Original first',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    };
    const second = { ...first, id: '2', content: 'Original second' };
    act(() => result.current.commitEditedNodes([first, second]));
    act(() => result.current.applySnippet([{ ...first, content: 'Inserted' }], '2'));
    expect(new Set(result.current.nodes.map((node) => node.id)).size).toBe(3);
    const inserted = result.current.nodes[2];
    act(() => result.current.deleteNode(inserted.id));
    expect(result.current.nodes.map((node) => node.content)).toEqual([
      'Original first',
      'Original second',
    ]);
    act(() => result.current.undo());
    expect(result.current.nodes.map((node) => node.content)).toEqual([
      'Original first',
      'Original second',
      'Inserted',
    ]);
    act(() => result.current.undo());
    expect(result.current.nodes).toEqual([first, second]);
    act(() => result.current.applySnippet([{ ...first, content: 'Replacement' }], '2', true));
    expect(result.current.nodes.map((node) => node.content)).toEqual([
      'Original first',
      'Replacement',
    ]);
    expect(new Set(result.current.nodes.map((node) => node.id)).size).toBe(2);
    act(() => result.current.undo());
    expect(result.current.nodes).toEqual([first, second]);
  });

  it('discards stale applyNodeSource results when switching scenes mid-parse', async () => {
    let resolveParse!: (nodes: WebGalNode[]) => void;
    vi.mocked(parseScene).mockImplementationOnce(
      () => new Promise<WebGalNode[]>((resolve) => { resolveParse = resolve; }),
    );

    const sceneANode: WebGalNode = {
      id: '1',
      type: 'dialogue',
      character: '林夏',
      content: '场次 A 原句',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    };
    const sceneBNode: WebGalNode = {
      id: '1',
      type: 'dialogue',
      character: '陆川',
      content: '场次 B 原句',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    };

    const { result, rerender } = renderHook(
      ({ sceneKey }) => useSceneDocument(sceneKey),
      { initialProps: { sceneKey: '/proj:scene_a.txt' } },
    );

    act(() => {
      result.current.setNodes([sceneANode]);
      result.current.setDirty(false);
    });

    let applyPromise!: Promise<boolean>;
    act(() => {
      applyPromise = result.current.applyNodeSource('1', '林夏:场次 A 修改后;');
    });

    // Switch to scene B before parseScene resolves.
    rerender({ sceneKey: '/proj:scene_b.txt' });
    act(() => {
      result.current.setNodes([sceneBNode]);
      result.current.setDirty(false);
    });

    let applied = true;
    await act(async () => {
      resolveParse([{ ...sceneANode, content: '场次 A 修改后' }]);
      applied = await applyPromise;
    });

    expect(applied).toBe(false);
    expect(result.current.nodes).toEqual([sceneBNode]);
    expect(result.current.dirty).toBe(false);
  });

  it('rejects multi-line or trailing-comment single-line source without calling parseScene', async () => {
    const { result } = renderHook(() => useSceneDocument('/proj:start.txt'));
    const node: WebGalNode = {
      id: '1',
      type: 'dialogue',
      character: '林夏',
      content: '原句',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    };
    act(() => result.current.setNodes([node]));

    await expect(
      result.current.applyNodeSource('1', '林夏:你好;行尾备注'),
    ).rejects.toThrow(/分号后/);
    await expect(
      result.current.applyNodeSource('1', '林夏:第一句;\n林夏:第二句;'),
    ).rejects.toThrow(/多行/);
    expect(parseScene).not.toHaveBeenCalled();
  });
});
