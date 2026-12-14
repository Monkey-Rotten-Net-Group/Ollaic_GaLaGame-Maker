import { describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { getTool } from './ai-tools';
import { isSessionDigest } from '../hooks/useChatSession';

describe('plan_assets tool', () => {
  it('stages missing background/CG asset cards instead of script commands', async () => {
    const tool = getTool('plan_assets');
    expect(tool).toBeTruthy();

    const staged = await tool!.run({
      assets: [
        {
          category: 'background',
          title: '灰色房间信件',
          sceneFile: 'start.txt',
          targetStem: 'gray_room_letter',
          prompt: '灰色房间, 桌上一封信, 阴天冷光',
        },
      ],
    }, { projectPath: '/tmp/project', currentSceneName: 'start.txt' });

    expect(staged).toEqual({
      tool: 'plan_assets',
      assets: [
        {
          category: 'background',
          title: '灰色房间信件',
          sceneFile: 'start.txt',
          targetStem: 'gray_room_letter',
          prompt: '灰色房间, 桌上一封信, 阴天冷光',
        },
      ],
    });
  });

  it('rejects empty asset plans', async () => {
    const tool = getTool('plan_assets');
    await expect(tool!.run({ assets: [] }, { projectPath: '/tmp/project', currentSceneName: 'start.txt' }))
      .rejects
      .toThrow('plan_assets 需要非空 assets');
  });
});

describe('autonomous memory tools', () => {
  it('persists adds, updates and deletes directly instead of staging them', async () => {
    const ctx = { projectPath: '/tmp/project', currentSceneName: 'start.txt' };
    const stored = { worldSetting: '', writingStyle: '', userPreferences: '', updatedAt: '42', entries: [] };
    vi.mocked(invoke).mockResolvedValue(stored);
    expect(getTool('add_memory')?.kind).toBe('memory');
    expect(await getTool('add_memory')!.run({ category: 'plot', content: '主角转学' }, ctx)).toBe(stored);
    expect(invoke).toHaveBeenLastCalledWith('add_project_memory_entry', { projectPath: '/tmp/project', category: 'plot', content: '主角转学', source: 'agent' });
    await getTool('update_memory')!.run({ id: 'm1', expectedUpdatedAt: '41', content: '主角已经毕业' }, ctx);
    expect(invoke).toHaveBeenLastCalledWith('update_project_memory_entry', { projectPath: '/tmp/project', id: 'm1', patch: { content: '主角已经毕业' }, source: 'agent', expectedUpdatedAt: '41' });
    await getTool('delete_memory')!.run({ id: 'm1', expectedUpdatedAt: '42' }, ctx);
    expect(invoke).toHaveBeenLastCalledWith('delete_project_memory_entry', { projectPath: '/tmp/project', id: 'm1', expectedUpdatedAt: '42' });
    expect(getTool('edit_memory')).toBeUndefined();
  });

  it('validates categories and requires a revision before update or deletion', async () => {
    const ctx = { projectPath: '/tmp/project', currentSceneName: 'start.txt' };
    await expect(getTool('add_memory')!.run({ category: '__proto__', content: '内容' }, ctx)).rejects.toThrow('记忆分类无效');
    await expect(getTool('update_memory')!.run({ id: 'm1', content: '内容' }, ctx)).rejects.toThrow('expectedUpdatedAt');
    await expect(getTool('delete_memory')!.run({ id: 'm1' }, ctx)).rejects.toThrow('expectedUpdatedAt');
  });
});

describe('list_scenes and read_scene tools', () => {
  it('orders scenes from start.txt along outgoing transitions and infers titles when headers are absent', async () => {
    const scripts: Record<string, string> = {
      '/tmp/project/game/scene/afterbell.txt':
        '; Ollaic Agent scene: 陌生名字\nintro:陌生名字;\n:结局;\nend;',
      '/tmp/project/game/scene/archive.txt':
        'intro:誓约留下的缺口;\nchoose:查遗址:traces.txt|见议事会:council.txt;',
      '/tmp/project/game/scene/council.txt': ':议事会;\nchangeScene:afterbell.txt;',
      '/tmp/project/game/scene/start.txt': 'intro:山路尽头的钟声;\nchangeScene:archive.txt;',
      '/tmp/project/game/scene/traces.txt': 'intro:旧事故的回声;\nchangeScene:council.txt;',
    };
    vi.mocked(invoke).mockImplementation(async (cmd, args: any) => {
      if (cmd === 'list_scenes') {
        return ['afterbell.txt', 'archive.txt', 'council.txt', 'start.txt', 'traces.txt'];
      }
      if (cmd === 'get_scene_path') {
        return `/tmp/project/game/scene/${args.sceneName}`;
      }
      if (cmd === 'read_file_text') {
        return scripts[args.path] ?? '';
      }
      return undefined;
    });

    const result = (await getTool('list_scenes')!.run(
      {},
      { projectPath: '/tmp/project', currentSceneName: 'start.txt' },
    )) as {
      currentScene: string;
      scenes: Array<{
        file: string;
        chapter: string;
        totalLines: number;
        nextScenes: string[];
        current?: boolean;
      }>;
    };

    expect(result.currentScene).toBe('start.txt');
    expect(result.scenes.map((scene) => scene.file)).toEqual([
      'start.txt',
      'archive.txt',
      'traces.txt',
      'council.txt',
      'afterbell.txt',
    ]);
    expect(result.scenes[0]).toMatchObject({
      file: 'start.txt',
      chapter: '山路尽头的钟声',
      nextScenes: ['archive.txt'],
      current: true,
    });
    expect(result.scenes[1]).toMatchObject({
      file: 'archive.txt',
      chapter: '誓约留下的缺口',
      nextScenes: ['traces.txt', 'council.txt'],
    });
    expect(result.scenes[4]).toMatchObject({
      file: 'afterbell.txt',
      chapter: '陌生名字',
      nextScenes: [],
    });
  });

  it('short-circuits redundant full reads of the active scene already injected in system context', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd, args: any) => {
      if (cmd === 'get_scene_path') return `/tmp/project/game/scene/${args.sceneName}`;
      if (cmd === 'read_file_text') return 'intro:山路尽头的钟声;\n:第二行;';
      return undefined;
    });

    const currentRead = (await getTool('read_scene')!.run(
      { name: 'start.txt', maxLines: 400 },
      {
        projectPath: '/tmp/project',
        currentSceneName: 'start.txt',
        currentSceneContext: { source: 'intro:山路尽头的钟声;\n:第二行;', fullyIncluded: true },
      },
    )) as Record<string, unknown>;
    expect(currentRead).toMatchObject({
      name: 'start.txt',
      alreadyInSystemContext: true,
      totalLines: 2,
      truncated: false,
    });
    expect(currentRead.text).toBeUndefined();

    const otherRead = (await getTool('read_scene')!.run(
      { name: 'archive.txt', maxLines: 400 },
      { projectPath: '/tmp/project', currentSceneName: 'start.txt' },
    )) as Record<string, unknown>;
    expect(otherRead).toMatchObject({
      name: 'archive.txt',
      totalLines: 2,
      truncated: false,
      text: '1: intro:山路尽头的钟声;\n2: :第二行;',
    });
  });

  it('pages through the live draft when the active scene context only includes an excerpt', async () => {
    const source = 'intro:未保存章节;\r\n\r\n:选中的对白;\r\n:后续对白;';
    const currentSceneContext = { source, fullyIncluded: false };
    const ctx = { projectPath: '/tmp/project', currentSceneName: 'start.txt', currentSceneContext };
    const tool = getTool('read_scene');
    if (!tool) throw new Error('read_scene is required');
    const first = await tool.run({ name: 'start.txt', maxLines: 2 }, ctx);
    const next = await tool.run({ name: 'start.txt', fromLine: 3, maxLines: 2 }, ctx);
    expect(first).toMatchObject({ text: '1: intro:未保存章节;\n2: ', totalLines: 4, truncated: true });
    expect(next).toMatchObject({ text: '3: :选中的对白;\n4: :后续对白;', totalLines: 4 });
  });

  it('returns staged scene contents instead of short-circuiting or reading stale disk files', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd, args: any) => {
      if (cmd === 'list_scenes') return ['start.txt'];
      if (cmd === 'get_scene_path') return `/tmp/project/game/scene/${args.sceneName}`;
      if (cmd === 'read_file_text') {
        if (args.path.endsWith('start.txt')) return 'intro:旧内容;';
        throw new Error('File not found');
      }
      return undefined;
    });

    const stagedSceneContents = new Map<string, string>([
      ['start.txt', 'intro:新章节;\n:已暂存的第二行;\nchangeScene:branch.txt;'],
      ['branch.txt', 'intro:新分支;\n:分支正文;\nend;'],
    ]);

    const readEditedCurrent = (await getTool('read_scene')!.run(
      { name: 'start.txt', maxLines: 100 },
      { projectPath: '/tmp/project', currentSceneName: 'start.txt', stagedSceneContents },
    )) as Record<string, unknown>;
    expect(readEditedCurrent.alreadyInSystemContext).toBeUndefined();
    expect(readEditedCurrent.text).toBe(
      '1: intro:新章节;\n2: :已暂存的第二行;\n3: changeScene:branch.txt;',
    );

    const readNewBranch = (await getTool('read_scene')!.run(
      { name: 'branch.txt', maxLines: 100 },
      { projectPath: '/tmp/project', currentSceneName: 'start.txt', stagedSceneContents },
    )) as Record<string, unknown>;
    expect(readNewBranch.text).toBe('1: intro:新分支;\n2: :分支正文;\n3: end;');

    const listed = (await getTool('list_scenes')!.run(
      {},
      { projectPath: '/tmp/project', currentSceneName: 'start.txt', stagedSceneContents },
    )) as { scenes: Array<{ file: string; chapter: string; nextScenes: string[] }> };
    expect(listed.scenes.map((scene) => scene.file)).toEqual(['start.txt', 'branch.txt']);
    expect(listed.scenes[1]).toMatchObject({
      file: 'branch.txt',
      chapter: '新分支',
      nextScenes: [],
    });
  });

  it('strips command flags and inline comments when extracting scene transitions and chapters', async () => {
    const scripts: Record<string, string> = {
      '/tmp/project/game/scene/a.txt':
        'intro:A线 -hold; inline comment\nchangeScene:b.txt; continue the chapter',
      '/tmp/project/game/scene/b.txt': 'intro:B线;\ncallScene:c.txt -when=flag; note',
      '/tmp/project/game/scene/c.txt': ':终点;\nend;',
      '/tmp/project/game/scene/start.txt':
        'choose:Go:a.txt|Stay:b.txt|Inspect:local_label -when=ready; branch comment',
    };
    vi.mocked(invoke).mockImplementation(async (cmd, args: any) => {
      if (cmd === 'list_scenes') {
        return ['a.txt', 'b.txt', 'c.txt', 'start.txt'];
      }
      if (cmd === 'get_scene_path') {
        return `/tmp/project/game/scene/${args.sceneName}`;
      }
      if (cmd === 'read_file_text') {
        return scripts[args.path] ?? '';
      }
      return undefined;
    });

    const result = (await getTool('list_scenes')!.run(
      {},
      { projectPath: '/tmp/project', currentSceneName: 'start.txt' },
    )) as {
      scenes: Array<{ file: string; chapter: string; nextScenes: string[] }>;
    };

    expect(result.scenes).toEqual([
      expect.objectContaining({
        file: 'start.txt',
        nextScenes: ['a.txt', 'b.txt'],
      }),
      expect.objectContaining({
        file: 'a.txt',
        chapter: 'A线',
        nextScenes: ['b.txt'],
      }),
      expect.objectContaining({
        file: 'b.txt',
        chapter: 'B线',
        nextScenes: ['c.txt'],
      }),
      expect.objectContaining({
        file: 'c.txt',
        nextScenes: [],
      }),
    ]);
  });
});

describe('search_assets tool', () => {
  it('finds listed assets by scoped aliases, descriptions, and tags while returning real files', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'list_assets') return [
        { name: 'bg_017.webp', category: 'background' },
        { name: 'bg_018.webp', category: 'background' },
        { name: 'bg_019.webp', category: 'background' },
      ];
      if (command === 'load_asset_metadata') return {
        aliases: { 'bg_017.webp': '旧称', 'background/bg_017.webp': '教学楼', 'figure/bg_018.webp': '教学楼' },
        descriptions: { 'background/bg_017.webp': '晚自习结束后的雨夜教室', 'background/deleted.webp': '雨夜教室' },
        tags: { 'background/bg_017.webp': ['雨夜', '教室'], 'bg_019.webp': ['操场'] },
        references: {}, sceneCards: {}, cgCards: {}, voiceCards: {}, deletedSceneCards: [], deletedCgCards: [], deletedVoiceCards: [],
      };
      throw new Error(`Unexpected IPC command: ${command}`);
    });
    const tool = getTool('search_assets');
    if (!tool) throw new Error('search_assets is required');
    const ctx = { projectPath: '/tmp/project', currentSceneName: 'start.txt' };
    const expected = {
      total: 1, truncated: false,
      assets: [{ name: 'bg_017.webp', category: 'background', alias: '教学楼', description: '晚自习结束后的雨夜教室', tags: ['雨夜', '教室'] }],
    };
    for (const query of ['雨夜教室', '教学楼', '雨夜 教室', '晚自习', 'BG_017']) {
      expect(await tool.run({ category: 'background', query }, ctx)).toEqual(expected);
    }
    expect(await tool.run({ category: 'background', query: '操场' }, ctx)).toMatchObject({
      assets: [{ name: 'bg_019.webp', tags: ['操场'] }],
    });
  });

  it('still finds real filenames when asset metadata cannot be loaded', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'list_assets') return [{ name: 'bg_017.webp', category: 'background' }];
      throw new Error('metadata unavailable');
    });
    const tool = getTool('search_assets');
    if (!tool) throw new Error('search_assets is required');
    const result = await tool.run({ category: 'background', query: 'BG_017' }, {
      projectPath: '/tmp/project',
      currentSceneName: 'start.txt',
    });
    expect(result).toEqual({
      total: 1, truncated: false, assets: [{ name: 'bg_017.webp', category: 'background' }],
    });
  });
});

describe('isSessionDigest', () => {
  it('accepts valid string-array digests and rejects malformed array elements', () => {
    const valid = {
      version: 1,
      goal: '扩写雾钟镇开篇',
      decisions: ['保留沙耶视角'],
      completed: ['edit_scene: 完成'],
      openQuestions: [],
      nextStep: '继续写集市调查',
      sourceMessageIds: ['m1', 'm2'],
      updatedAt: '2026-10-31T09:00:00.000Z',
    };
    expect(isSessionDigest(valid)).toBe(true);
    expect(isSessionDigest({ ...valid, decisions: [{ text: 'bad' }] })).toBe(false);
    expect(isSessionDigest(null)).toBe(false);
  });
});
