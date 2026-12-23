import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssetManager } from './AssetManager';
import {
  renameAsset,
  findAssetUsages,
  listAssets,
  listAllAssets,
  type AssetInfo,
} from '../lib/assets-ipc';
import {
  emptyAssetMetadata,
  renameAssetMetadataFilename,
  loadAssetMetadata,
} from '../lib/asset-metadata';
import { getAiTtsConfig } from '../lib/ai-ipc';
import { getScenePath, loadScene, openProject } from '../lib/webgal-ipc';
import { listCharacters } from '../lib/character-ipc';

vi.mock('../lib/assets-ipc', () => ({
  listAssets: vi.fn(),
  listAllAssets: vi.fn(),
  importAsset: vi.fn(),
  saveGeneratedAsset: vi.fn(),
  deleteAsset: vi.fn(),
  renameAsset: vi.fn(),
  findAssetUsages: vi.fn(async () => []),
}));

vi.mock('../lib/asset-metadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/asset-metadata')>()),
  loadAssetMetadata: vi.fn(),
  saveAssetMetadata: vi.fn(async () => {}),
}));

vi.mock('../lib/ai-ipc', () => ({
  getAiImageConfig: vi.fn(),
  getAiTtsConfig: vi.fn(),
  aiGenerateImage: vi.fn(),
  aiGenerateTts: vi.fn(),
  listenAiMediaGenerationProgress: vi.fn(async () => vi.fn()),
}));

vi.mock('../lib/webgal-ipc', () => ({
  getScenePath: vi.fn(),
  loadScene: vi.fn(async () => []),
  openProject: vi.fn(),
  saveScene: vi.fn(),
}));

vi.mock('../lib/character-ipc', () => ({
  listCharacters: vi.fn(async () => []),
}));

const projectPath = '/tmp/project';

const bgmAsset: AssetInfo = {
  name: 'battle_theme.mp3',
  path: `${projectPath}/game/bgm/battle_theme.mp3`,
  category: 'bgm',
  size: 1024,
  extension: 'mp3',
};

const backgroundAsset: AssetInfo = {
  name: 'classroom.png',
  path: `${projectPath}/game/background/classroom.png`,
  category: 'background',
  size: 2048,
  extension: 'png',
};

function renderManager() {
  return render(
    <MemoryRouter initialEntries={['/projects/demo/assets']}>
      <Routes>
        <Route path="/projects/:projectId/assets" element={<AssetManager />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AssetManager inspector AI generation entry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadScene).mockResolvedValue([]);
    vi.mocked(findAssetUsages).mockResolvedValue([]);
    localStorage.setItem('project-path-demo', projectPath);
    vi.mocked(loadAssetMetadata).mockResolvedValue({
      aliases: {},
      descriptions: {},
      references: {},
      sceneCards: {},
      cgCards: {},
      voiceCards: {},
      deletedSceneCards: [],
      deletedCgCards: [],
      deletedVoiceCards: [],
    } as any);
    vi.mocked(getScenePath).mockResolvedValue(`${projectPath}/game/scene/scene1.txt`);
    vi.mocked(openProject).mockResolvedValue({ scenes: [] } as any);
    vi.mocked(getAiTtsConfig).mockResolvedValue({ provider: 'openai', model: 'tts-1' } as any);
    vi.mocked(listAllAssets).mockResolvedValue([]);
    vi.mocked(listAssets).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('renames only matching vocal bindings without changing the source metadata', () => {
    const metadata = emptyAssetMetadata();
    metadata.voiceCards.a = {
      id: 'a',
      character: 'Alice',
      text: 'Hello',
      emotion: '',
      prompt: '',
      targetStem: 'custom',
      voiceAsset: 'line.opus',
    };
    const rename = (category: string) =>
      renameAssetMetadataFilename(metadata, category, 'line.opus', 'hello.opus');
    expect(rename('vocal').voiceCards.a).toMatchObject({
      voiceAsset: 'hello.opus',
      targetStem: 'custom',
    });
    expect(rename('bgm').voiceCards.a.voiceAsset).toBe('line.opus');
    expect(metadata.voiceCards.a.voiceAsset).toBe('line.opus');
  });

  it('allows cancelling a vocal rename before any script references change', async () => {
    const user = userEvent.setup();
    const asset = { ...bgmAsset, category: 'vocal', name: 'hello.mp3' };
    vi.mocked(listAssets).mockImplementation(async (_, category) =>
      category === 'vocal' ? [asset] : [],
    );
    vi.mocked(findAssetUsages).mockResolvedValue([
      {
        sceneFile: 'start.txt',
        lineNumber: 1,
        command: 'playEffect',
        lineContent: 'playEffect:hello.mp3;',
      },
    ]);
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('intro');
    try {
      renderManager();
      await user.click(await screen.findByRole('button', { name: /^音频/ }));
      await user.click(screen.getByRole('button', { name: '语音 / 音效' }));
      await user.click(await screen.findByRole('button', { name: /未关联场景/ }));
      await user.click(await screen.findByText('hello.mp3'));
      await user.click(screen.getByRole('button', { name: '重命名素材' }));
      expect(await screen.findByText(/1 处剧本引用/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '取消' }));
      expect(renameAsset).not.toHaveBeenCalled();
    } finally {
      prompt.mockRestore();
    }
  });

  it('ignores late BGM results after switching to vocal files', async () => {
    const user = userEvent.setup();
    let finish: (files: AssetInfo[]) => void = () => {
      throw new Error('Request not started');
    };
    const slow = new Promise<AssetInfo[]>((resolve) => {
      finish = resolve;
    });
    vi.mocked(listAssets).mockImplementation(async (_, category) => {
      if (category === 'bgm') return slow;
      if (category === 'vocal') return [{ ...bgmAsset, category: 'vocal', name: 'current.mp3' }];
      return [];
    });
    renderManager();
    await user.click(await screen.findByRole('button', { name: /^音频/ }));
    await user.click(screen.getByRole('button', { name: '语音 / 音效' }));
    await user.click(await screen.findByRole('button', { name: /未关联场景/ }));
    await act(async () => {
      finish([bgmAsset]);
      await slow;
    });
    expect(screen.getByText('current.mp3')).toBeInTheDocument();
    expect(screen.queryByText(bgmAsset.name)).toBeNull();
  });

  it('loads Opus duration, filters references and edits details without rescanning', async () => {
    const user = userEvent.setup();
    const files = ['line.opus', 'bell.opus'].map((name) => ({
      ...bgmAsset,
      name,
      category: 'vocal',
      extension: 'opus',
      path: projectPath + '/game/vocal/' + name,
    }));
    vi.mocked(listAssets).mockImplementation(async (_, category) =>
      category === 'vocal' ? files : [],
    );
    vi.mocked(listAllAssets).mockResolvedValue(files);
    vi.mocked(openProject).mockResolvedValue({
      path: projectPath,
      config: {},
      scenes: ['start.txt'],
    });
    const node = { position: { x: 0, y: 0 }, connections: [], flags: [] };
    vi.mocked(loadScene).mockResolvedValue([
      { id: '1', type: 'dialogue', content: 'Hello', voice: 'line.opus', ...node },
      { id: '2', type: 'playEffect', content: 'bell.opus', ...node },
      { id: '3', type: 'playEffect', content: 'missing.wav', ...node },
    ]);
    const { container } = renderManager();
    await user.click(await screen.findByRole('button', { name: /^音频/ }));
    await user.click(await screen.findByRole('button', { name: '语音 / 音效' }));
    await user.click(await screen.findByText(/剧本引用的音效/));
    expect(await screen.findByText('missing.wav')).toBeInTheDocument();
    expect(screen.getByText('待导入')).toBeInTheDocument();
    expect(screen.getByText('已就绪')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '音效' }));
    expect(screen.queryByText('line.opus')).toBeNull();
    await user.click(screen.getByRole('button', { name: '语音' }));
    expect(screen.queryByText('bell.opus')).toBeNull();
    expect(screen.queryByText('line.opus')).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: '全选 start.txt' }));
    expect(screen.getByText('复制选中文件名（1）')).toBeInTheDocument();
    expect(loadScene).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '音效' }));
    await user.click(screen.getByRole('button', { name: '全选当前' }));
    await user.click(screen.getByRole('button', { name: '复制选中文件名（2）' }));
    expect(await navigator.clipboard.readText()).toBe('line.opus\nbell.opus');
    await user.click(screen.getByRole('button', { name: '清空选择' }));
    expect(screen.getByRole('button', { name: '复制选中文件名（0）' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '语音' }));
    await user.click(screen.getByRole('button', { name: '全选当前' }));
    await user.click(screen.getByRole('button', { name: '按角色' }));
    expect(screen.getByRole('checkbox', { name: '全选 旁白' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: /旁白/ }));
    const audio = container.querySelector('audio[preload="metadata"]');
    if (!audio) throw new Error('Expected audio metadata preload');
    Object.defineProperty(audio, 'duration', { value: 65 });
    fireEvent.loadedMetadata(audio);
    expect(screen.getByText(/1:05/)).toBeInTheDocument();
    await user.click(screen.getByText('line.opus'));
    await user.click(screen.getByRole('button', { name: /复制语音参数/ }));
    expect(await navigator.clipboard.readText()).toBe('-vocal=./game/vocal/line.opus');
    vi.mocked(loadScene).mockClear();
    vi.mocked(openProject).mockClear();
    await user.type(screen.getByLabelText('素材显示名称'), 'Greeting');
    await user.type(screen.getByLabelText('素材描述'), 'Intro');
    expect(loadScene).not.toHaveBeenCalled();
    expect(openProject).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '切换为列表视图' }));
    expect(screen.getByText(/line\.opus ·/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '删除素材' }).length).toBeGreaterThan(0);
  });

  it('hides the AI generate button for imported BGM files', async () => {
    const user = userEvent.setup();
    vi.mocked(listAssets).mockImplementation(async (_project, category) =>
      category === 'bgm' ? [bgmAsset] : [],
    );
    vi.mocked(listAllAssets).mockResolvedValue([bgmAsset]);

    renderManager();

    await user.click(await screen.findByRole('button', { name: /^音频/ }));
    const card = await screen.findByText('battle_theme.mp3');
    await user.click(card);

    expect(screen.getByRole('button', { name: '重命名素材' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI 生成' })).not.toBeInTheDocument();
  });

  it('keeps the AI generate button for image assets', async () => {
    const user = userEvent.setup();
    vi.mocked(listAssets).mockImplementation(async (_project, category) =>
      category === 'background' ? [backgroundAsset] : [],
    );
    vi.mocked(listAllAssets).mockResolvedValue([backgroundAsset]);

    renderManager();

    await user.click(await screen.findByText('classroom.png'));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'AI 生成' })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: '素材描述' })).toBeInTheDocument();
    });
  });

  it('shows references only for the selected asset and frees the inspector on close', async () => {
    const user = userEvent.setup();
    vi.mocked(listAssets).mockResolvedValue([backgroundAsset]);
    vi.mocked(listAllAssets).mockResolvedValue([backgroundAsset, bgmAsset]);
    vi.mocked(findAssetUsages).mockImplementation(async (_path, name) => [
      {
        sceneFile: name === backgroundAsset.name ? 'classroom.txt' : 'concert.txt',
        lineNumber: 2,
        lineContent: name,
        command: name === backgroundAsset.name ? 'changeBg' : 'bgm',
      },
    ]);

    renderManager();
    const card = await screen.findByText(backgroundAsset.name);
    const inspector = () => screen.queryByRole('complementary', { name: '素材详情' });
    expect(inspector()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建场景' })).toBeVisible();
    expect(findAssetUsages).not.toHaveBeenCalled();

    await user.click(card);
    expect(await screen.findByText('classroom.txt 第 2 行')).toBeVisible();
    expect(inspector()).toBeVisible();
    expect(screen.queryByText(/concert\.txt/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '关闭素材详情' }));
    expect(inspector()).not.toBeInTheDocument();
    expect(card).toBeVisible();
  });

  it('keeps category badges independent of the active files and search query', async () => {
    const user = userEvent.setup();
    const cgAsset = { ...backgroundAsset, name: 'ending_cg.png' };
    vi.mocked(listAllAssets).mockResolvedValue([backgroundAsset, cgAsset, bgmAsset]);
    vi.mocked(listAssets).mockImplementation(async (_project, category) =>
      category === 'background' ? [backgroundAsset, cgAsset] : category === 'bgm' ? [bgmAsset] : [],
    );
    vi.mocked(loadAssetMetadata).mockResolvedValue({
      aliases: {},
      descriptions: {},
      tags: {},
      references: {},
      sceneCards: {},
      voiceCards: {},
      deletedSceneCards: [],
      deletedCgCards: [],
      deletedVoiceCards: [],
      cgCards: {
        ending: {
          id: 'ending',
          title: 'Ending',
          imageAsset: cgAsset.name,
          targetStem: 'ending_cg',
          prompt: '',
          style: '',
          negativePrompt: '',
        },
      },
    });
    renderManager();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^场景\s*\d/ })).toHaveTextContent('1'),
    );
    expect(screen.getByRole('button', { name: /^CG/ })).toHaveTextContent('1');
    await user.click(screen.getByRole('button', { name: /^音频/ }));
    await screen.findByText(bgmAsset.name);
    expect(screen.getByRole('button', { name: /^场景\s*\d/ })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: /^CG/ })).toHaveTextContent('1');
    const search = screen.getByRole('textbox', { name: '搜索素材' });
    await user.type(search, 'no matching material');
    expect(screen.getByRole('button', { name: /^场景\s*\d/ })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: /^CG/ })).toHaveTextContent('1');
  });
});
