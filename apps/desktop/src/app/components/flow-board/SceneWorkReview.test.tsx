import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScenePlan, StoryPlan } from '../../lib/pipeline-types';
import { rememberHandSavedScene } from '../../lib/scene-hand-edits';
import { SceneWorkReview } from './SceneWorkReview';

const { nodes, fileText } = vi.hoisted(() => ({
  fileText: 'scene file text',
  nodes: [
    {
      id: '1',
      type: 'comment',
      content: 'Ollaic Agent scene: opening',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: '2',
      type: 'dialogue',
      character: '陆川',
      content: '……',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: '3',
      type: 'narrator',
      content: '站台上的风很冷。',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: '4',
      type: 'changeBg',
      asset: 'bg_opening.png',
      content: '',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: '5',
      type: 'dialogue',
      content: '（同一句的续行）',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
  ],
}));

vi.mock('../../lib/webgal-ipc', () => ({
  getScenePath: vi.fn(async (project: string, file: string) => `${project}/game/scene/${file}`),
  readFileText: vi.fn(async () => fileText),
  parseScene: vi.fn(async () => nodes),
}));

const scene: ScenePlan = {
  id: 'opening',
  file: 'opening.txt',
  chapterId: 'ch1',
  title: '站台',
  summary: '陆川在站台等车。',
  characterIds: [],
};

const plan = {
  scenes: [],
  sceneDrafts: [
    {
      sceneId: 'opening',
      title: '站台',
      beats: [
        { speaker: '陆川', text: '……' },
        { speaker: null, text: '站台上的风很冷。' },
      ],
    },
  ],
} as unknown as StoryPlan;

function renderReview(overrides: Partial<React.ComponentProps<typeof SceneWorkReview>> = {}) {
  const props = {
    projectPath: '/proj',
    scene,
    plan: null,
    busy: false,
    onPlayFromLine: vi.fn(),
    onEditLine: vi.fn(async () => {}),
    ...overrides,
  };
  render(<SceneWorkReview {...props} />);
  return props;
}

beforeEach(() => {
  localStorage.clear();
});

describe('SceneWorkReview', () => {
  it('shows the scene as readable lines without production comments', async () => {
    renderReview();
    expect(await screen.findByDisplayValue('……')).toBeInTheDocument();
    expect(screen.getByDisplayValue('站台上的风很冷。')).toBeInTheDocument();
    expect(screen.getByText('bg_opening.png')).toBeInTheDocument();
    expect(screen.queryByText(/Ollaic Agent scene/)).not.toBeInTheDocument();
    expect(screen.queryByText(/"type"/)).not.toBeInTheDocument();
  });

  it('saves an edited line before playing from it', async () => {
    const user = userEvent.setup();
    const props = renderReview();
    const line = await screen.findByDisplayValue('……');
    await user.clear(line);
    await user.type(line, '我改了这一句');
    await user.click(screen.getByRole('button', { name: '从此句试玩：第 2 行' }));
    await waitFor(() => expect(props.onPlayFromLine).toHaveBeenCalledWith('opening.txt', 1));
    expect(props.onEditLine).toHaveBeenCalledWith('opening.txt', 1, '我改了这一句');
  });

  it('saves drafts without playing', async () => {
    const user = userEvent.setup();
    const props = renderReview();
    const line = await screen.findByDisplayValue('站台上的风很冷。');
    await user.clear(line);
    await user.type(line, '风停了。');
    await user.click(screen.getByRole('button', { name: /保存修改/ }));
    await waitFor(() =>
      expect(props.onEditLine).toHaveBeenCalledWith('opening.txt', 2, '风停了。'),
    );
    expect(props.onPlayFromLine).not.toHaveBeenCalled();
  });

  it('marks a scene the author saved by hand', async () => {
    rememberHandSavedScene('/proj', 'opening.txt', fileText);
    renderReview();
    expect(await screen.findByText('已手改')).toBeInTheDocument();
  });

  it('stays read-only without an edit handler', async () => {
    renderReview({ onEditLine: undefined });
    expect(await screen.findByText('……')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('falls back to the planned beats when the scene has no script file', async () => {
    const { readFileText } = await import('../../lib/webgal-ipc');
    vi.mocked(readFileText).mockRejectedValueOnce(new Error('missing'));
    renderReview({ plan });
    expect(await screen.findByText(/本场还没有剧本/)).toBeInTheDocument();
    expect(screen.getByText('站台上的风很冷。')).toBeInTheDocument();
  });

  it('preserves drafts without reloading when saving fails', async () => {
    const { readFileText } = await import('../../lib/webgal-ipc');
    vi.mocked(readFileText).mockClear();
    const user = userEvent.setup();
    const onEditLine = vi.fn(async () => {
      throw new Error('保存当前场景未保存修改失败，已取消本次编辑');
    });
    const props = renderReview({ onEditLine });

    const line = await screen.findByDisplayValue('站台上的风很冷。');
    expect(readFileText).toHaveBeenCalledTimes(1);

    await user.clear(line);
    await user.type(line, '风停了。');
    await user.click(screen.getByRole('button', { name: /保存修改/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '保存失败：保存当前场景未保存修改失败，已取消本次编辑',
    );
    expect(screen.getByDisplayValue('风停了。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /保存修改（1 处）/ })).toBeInTheDocument();
    expect(readFileText).toHaveBeenCalledTimes(1);
    expect(props.onPlayFromLine).not.toHaveBeenCalled();
  });

  it('preserves drafts and skips play when saving fails before playing', async () => {
    const { readFileText } = await import('../../lib/webgal-ipc');
    vi.mocked(readFileText).mockClear();
    const user = userEvent.setup();
    const onEditLine = vi.fn(async () => {
      throw new Error('保存当前场景未保存修改失败，已取消本次编辑');
    });
    const props = renderReview({ onEditLine });

    const line = await screen.findByDisplayValue('……');
    await user.clear(line);
    await user.type(line, '我改了这一句');
    await user.click(screen.getByRole('button', { name: '从此句试玩：第 2 行' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '保存失败：保存当前场景未保存修改失败，已取消本次编辑',
    );
    expect(screen.getByDisplayValue('我改了这一句')).toBeInTheDocument();
    expect(readFileText).toHaveBeenCalledTimes(1);
    expect(props.onPlayFromLine).not.toHaveBeenCalled();
  });
});
