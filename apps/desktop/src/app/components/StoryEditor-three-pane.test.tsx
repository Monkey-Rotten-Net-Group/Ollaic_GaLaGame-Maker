import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebGalNode } from '../lib/webgal-types';
import { StoryEditor } from './StoryEditor';
import {
  loadScene,
  openProject,
  parseScene,
  saveScene,
  serializeScene,
} from '../lib/webgal-ipc';

const mockPreview = {
  url: 'http://127.0.0.1:9000/?ollaicPreview=1',
  ready: true,
  error: null,
  revision: 1,
  sync: vi.fn(),
  jump: vi.fn(),
  previewDraft: vi.fn(),
  onFrameLoad: vi.fn(),
  reconnect: vi.fn(),
};

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: () => Promise.resolve(() => {}),
    destroy: vi.fn(),
  }),
}));

vi.mock('../hooks/useRuntimePreview', () => ({
  useRuntimePreview: () => mockPreview,
}));

vi.mock('../hooks/useFlowRunController', () => ({
  useFlowRunController: () => ({
    loading: false,
    busy: false,
    plan: null,
    assetQueue: null,
    state: { runStatus: 'idle', steps: [] },
    start: vi.fn(),
    runSetup: vi.fn(),
    runScene: vi.fn(),
    runTextDemo: vi.fn(),
  }),
}));

vi.mock('./story-editor/AiAssistantPanel', () => ({
  AiAssistantPanel: () => <div data-testid="ai-assistant-panel" />,
}));

vi.mock('../hooks/useAiAgent', () => ({
  useAiAgent: () => ({
    busy: false,
    committing: false,
    pendingChangeSet: null,
    messages: [],
    sendPrompt: vi.fn(),
    recordWorkflowTurn: vi.fn(),
  }),
}));

vi.mock('../lib/character-ipc', () => ({
  listCharacters: vi.fn().mockResolvedValue([]),
  listCharacterNames: vi.fn().mockResolvedValue([]),
}));

vi.mock('../lib/assets-ipc', () => ({
  listAssets: vi.fn().mockResolvedValue([]),
  syncSceneVoiceCards: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../lib/asset-metadata', () => ({
  ensureSceneCard: vi.fn((meta: unknown) => meta),
  extractSceneBackgroundAssets: vi.fn(() => []),
  loadAssetMetadata: vi.fn().mockResolvedValue({ sceneCards: {} }),
  saveAssetMetadata: vi.fn().mockResolvedValue(undefined),
  syncSceneCardsFromBackgrounds: vi.fn((meta: unknown) => meta),
  aliasesForCategory: vi.fn(() => ({})),
  emptyAssetMetadata: vi.fn(() => ({ sceneCards: {} })),
}));

vi.mock('../lib/webgal-ipc', async () => {
  const actual = await vi.importActual<typeof import('../lib/webgal-ipc')>('../lib/webgal-ipc');
  return {
    ...actual,
    openProject: vi.fn(),
    getScenePath: vi.fn(async (dir: string, scene: string) => `${dir}/game/scene/${scene}`),
    loadScene: vi.fn(),
    saveScene: vi.fn().mockResolvedValue(undefined),
    parseScene: vi.fn(),
    serializeScene: vi.fn(),
    readFileText: vi.fn().mockResolvedValue(''),
    setRuntimeTemplateDir: vi.fn().mockResolvedValue(undefined),
  };
});

const initialNodes: WebGalNode[] = [
  {
    id: '1',
    type: 'changeBg',
    asset: 'station.png',
    content: 'station.png',
    flags: [],
    position: { x: 0, y: 0 },
    connections: [],
  },
  {
    id: '2',
    type: 'dialogue',
    character: '林夏',
    content: '原始台词。',
    flags: [],
    position: { x: 0, y: 0 },
    connections: [],
  },
];

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/editor/demo-proj']}>
      <Routes>
        <Route path="/editor/:projectId" element={<StoryEditor />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('StoryEditor three-pane regressions', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('project-path-demo-proj', '/mock/project');
    vi.clearAllMocks();

    vi.mocked(openProject).mockResolvedValue({
      path: '/mock/project',
      config: { Game_name: '测试工程' },
      scenes: ['start.txt'],
    });
    vi.mocked(loadScene).mockResolvedValue(initialNodes);
    vi.mocked(serializeScene).mockImplementation(async (nodes) =>
      nodes
        .map((n) =>
          n.type === 'changeBg'
            ? `changeBg:${n.asset ?? n.content}${n.next ? ' -next' : ''};`
            : `${n.character ? `${n.character}:` : ''}${n.content};`,
        )
        .join('\n'),
    );
    vi.mocked(parseScene).mockImplementation(async (src) =>
      src
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, idx) => ({
          id: String(idx + 1),
          type: 'dialogue' as const,
          character: line.includes(':') ? line.split(':')[0] : '',
          content: line.replace(/^[^:]*:/, '').replace(/;$/, ''),
          flags: [],
          position: { x: 0, y: 0 },
          connections: [],
        })),
    );
  });

  afterEach(cleanup);

  it('applies full-scene source edits when returning to script stream and blocks leaving on parse error', async () => {
    const user = userEvent.setup();
    renderEditor();

    await screen.findByRole('button', { name: '原始台词。' });

    // Disable auto-save, then switch to full-scene source mode.
    await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: '自动保存' }));
    await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
    await user.click(screen.getByRole('menuitem', { name: '脚本源码' }));

    const textarea = await screen.findByLabelText('WebGAL 脚本编辑器');
    await user.clear(textarea);
    await user.type(textarea, '林夏:源码中修改后的台词。;');

    // Simulate parse failure: returning must stay in script source view without discarding edits.
    vi.mocked(parseScene).mockRejectedValueOnce(new Error('语法错误'));
    await user.click(screen.getByRole('button', { name: '返回剧本流' }));
    expect(screen.getByLabelText('WebGAL 脚本编辑器')).toHaveValue('林夏:源码中修改后的台词。;');

    // Now allow parseScene to succeed: returning applies edits and subsequent save persists them.
    await user.click(screen.getByRole('button', { name: '返回剧本流' }));
    await screen.findByRole('button', { name: '源码中修改后的台词。' });

    await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
    await user.click(screen.getByRole('menuitem', { name: /^保存/ }));

    await waitFor(() => expect(saveScene).toHaveBeenCalledTimes(1));
    const savedNodes = vi.mocked(saveScene).mock.calls[0][1];
    expect(savedNodes[0].content).toBe('源码中修改后的台词。');
  });

  it('previews unsaved draft lines in memory when auto-save is off instead of jumping to stale disk lines', async () => {
    const user = userEvent.setup();
    renderEditor();

    await screen.findByRole('button', { name: '原始台词。' });

    // Turn off auto-save.
    await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: '自动保存' }));

    // Edit the dialogue in-place so the document is dirty without saving to disk.
    await user.click(screen.getByRole('button', { name: '原始台词。' }));
    const contentArea = await screen.findByLabelText('对话内容');
    await user.clear(contentArea);
    await user.type(contentArea, '未保存的新台词。');
    mockPreview.jump.mockClear();
    mockPreview.previewDraft.mockClear();

    // Selecting the edited line while dirty + autosave off must use previewDraft, never jump to disk.
    await user.click(screen.getByRole('button', { name: '未保存的新台词。' }));

    await waitFor(() => expect(mockPreview.previewDraft).toHaveBeenCalled());
    expect(mockPreview.jump).not.toHaveBeenCalled();
    expect(mockPreview.previewDraft.mock.calls[0][0]).toContain('changeBg:station.png -next;');
    expect(mockPreview.previewDraft.mock.calls[0][0]).toContain('林夏:未保存的新台词。;');
  });

  it('keeps the exact same preview iframe mounted across docked, fullscreen, and floating layout switches', async () => {
    const user = userEvent.setup();
    renderEditor();

    const frame = await screen.findByTitle('WebGAL 实时预览');

    // Switch docked -> fullscreen (large)
    await user.click(screen.getByRole('button', { name: '全屏大预览' }));
    expect(screen.getByTitle('WebGAL 实时预览')).toBe(frame);

    // Switch fullscreen -> docked
    await user.click(screen.getByRole('button', { name: '返回工作区预览' }));
    expect(screen.getByTitle('WebGAL 实时预览')).toBe(frame);

    // Switch docked -> float -> docked
    await user.click(screen.getByRole('button', { name: '脱离为悬浮画中画' }));
    expect(screen.getByTitle('WebGAL 实时预览')).toBe(frame);

    await user.click(screen.getByRole('button', { name: '停靠实时画面回右栏' }));
    expect(screen.getByTitle('WebGAL 实时预览')).toBe(frame);
  });
});
