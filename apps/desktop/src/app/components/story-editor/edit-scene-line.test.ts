import { describe, expect, it, vi } from 'vitest';
import type { WebGalNode } from '../../lib/webgal-types';
import { editSceneLineInProject, type EditSceneLineDeps } from './edit-scene-line';

function makeNodes(): WebGalNode[] {
  return [
    {
      id: '1',
      type: 'dialogue',
      character: '陆川',
      content: '旧台词',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: '2',
      type: 'changeBg',
      asset: 'bg.png',
      content: '',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
  ];
}

function makeDeps(overrides: Partial<EditSceneLineDeps> = {}): EditSceneLineDeps {
  return {
    projectPath: '/proj',
    currentSceneName: 'opening.txt',
    isCurrentSceneDirty: () => false,
    saveCurrentScene: vi.fn(async () => true),
    getScenePath: vi.fn(async (project, file) => `${project}/game/scene/${file}`),
    loadScene: vi.fn(async () => makeNodes()),
    saveScene: vi.fn(async () => {}),
    markHandSaved: vi.fn(async () => {}),
    serializeScene: vi.fn(async () => 'serialized'),
    onCurrentSceneUpdated: vi.fn(),
    ...overrides,
  };
}

describe('editSceneLineInProject', () => {
  it('rejects when the current scene has unsaved edits and saving fails', async () => {
    const deps = makeDeps({
      isCurrentSceneDirty: () => true,
      saveCurrentScene: vi.fn(async () => false),
    });

    await expect(editSceneLineInProject(deps, 'opening.txt', 0, '新台词')).rejects.toThrow(
      '保存当前场景未保存修改失败，已取消本次编辑',
    );
    expect(deps.saveCurrentScene).toHaveBeenCalledTimes(1);
    expect(deps.getScenePath).not.toHaveBeenCalled();
    expect(deps.loadScene).not.toHaveBeenCalled();
    expect(deps.saveScene).not.toHaveBeenCalled();
    expect(deps.onCurrentSceneUpdated).not.toHaveBeenCalled();
  });

  it('saves pending edits first and updates the current scene on success', async () => {
    const deps = makeDeps({
      isCurrentSceneDirty: () => true,
      saveCurrentScene: vi.fn(async () => true),
    });

    await editSceneLineInProject(deps, 'opening.txt', 0, '新台词');

    expect(deps.saveCurrentScene).toHaveBeenCalledTimes(1);
    expect(deps.saveScene).toHaveBeenCalledWith(
      '/proj/game/scene/opening.txt',
      expect.arrayContaining([expect.objectContaining({ id: '1', content: '新台词' })]),
    );
    expect(deps.markHandSaved).toHaveBeenCalledWith('opening.txt');
    expect(deps.onCurrentSceneUpdated).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: '1', content: '新台词' })]),
      'serialized',
    );
  });

  it('does not save the current scene when editing a different scene file', async () => {
    const deps = makeDeps({
      currentSceneName: 'opening.txt',
      isCurrentSceneDirty: () => true,
      saveCurrentScene: vi.fn(async () => false),
    });

    await editSceneLineInProject(deps, 'other.txt', 0, '另一场台词');

    expect(deps.saveCurrentScene).not.toHaveBeenCalled();
    expect(deps.saveScene).toHaveBeenCalledWith(
      '/proj/game/scene/other.txt',
      expect.arrayContaining([expect.objectContaining({ id: '1', content: '另一场台词' })]),
    );
    expect(deps.onCurrentSceneUpdated).not.toHaveBeenCalled();
  });

  it('rejects when projectPath is unavailable or target line is not editable', async () => {
    await expect(
      editSceneLineInProject(makeDeps({ projectPath: '' }), 'opening.txt', 0, '新台词'),
    ).rejects.toThrow('项目路径不可用');

    await expect(editSceneLineInProject(makeDeps(), 'opening.txt', 1, '新台词')).rejects.toThrow(
      '目标剧本行不存在或不可编辑',
    );
  });
});
