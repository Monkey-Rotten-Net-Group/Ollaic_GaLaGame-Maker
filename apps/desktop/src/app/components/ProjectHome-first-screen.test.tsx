import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { open } from '@tauri-apps/plugin-dialog';
import { isTauri } from '@tauri-apps/api/core';
import { ProjectHome, type Project } from './ProjectHome';
import { openProject } from '../lib/webgal-ipc';
import { writeLastPosition } from '../lib/last-position';
import { createCompletedOnboardingState, saveOnboardingState } from '../lib/onboarding-state';

vi.mock('../lib/webgal-ipc');
vi.mock('../lib/project-memory');
vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));

const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router', () => ({ useNavigate: () => navigate }));

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'first',
    name: '明天的车票',
    description: '午夜站台',
    lastModified: '2026/12/14 00:18',
    path: '/stories/ticket',
    isFavorite: false,
    sceneCount: 6,
    ...overrides,
  };
}

function storeProjects(list: Project[]) {
  localStorage.setItem('webgal-projects', JSON.stringify(list));
}

beforeEach(() => {
  localStorage.clear();
  saveOnboardingState(createCompletedOnboardingState());
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(false);
  vi.mocked(open).mockResolvedValue(null);
  vi.mocked(openProject).mockImplementation(async (path) => ({ path, config: {}, scenes: [] }));
});

afterEach(cleanup);

describe('project home first screen', () => {
  it('shows one continue card instead of repeating a single project on the shelf', () => {
    storeProjects([project()]);
    render(<ProjectHome />);

    expect(screen.queryByRole('button', { name: '打开项目 明天的车票' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '继续创作' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收藏 明天的车票' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移入回收站 明天的车票' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '编辑设定' })).toBeInTheDocument();
  });

  it('hides empty filters and keeps one entry per action in an empty library', () => {
    storeProjects([]);
    render(<ProjectHome />);

    expect(screen.getByText('暂无项目')).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^项目（/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^收藏（/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^回收站（/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '视图切换' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '新建项目' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: '打开已有项目' })).toHaveLength(1);
  });

  it('hides filters that hold nothing and the tab that repeated all projects', () => {
    storeProjects([project(), project({ id: 'second', name: '下一站夏天' })]);
    render(<ProjectHome />);

    expect(screen.getByRole('button', { name: '项目（2）' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^收藏（/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^回收站（/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^最近/ })).not.toBeInTheDocument();
  });

  it('drops the abstract placeholder cover for the work name and scene count', () => {
    storeProjects([project(), project({ id: 'second', name: '下一站夏天', sceneCount: 8 })]);
    const { container } = render(<ProjectHome />);

    expect(container.querySelector('.ph-hero-visual')).toBeNull();
    expect(container.querySelector('.ph-card__visual svg')).toBeNull();
    expect(container.querySelectorAll('.ph-cover-placeholder')).toHaveLength(2);
    expect(screen.getAllByText('6 个场景').length).toBeGreaterThan(0);
  });

  it('keeps an author cover as the hero artwork', () => {
    storeProjects([project({ coverImage: 'data:image/png;base64,AAA' })]);
    const { container } = render(<ProjectHome />);

    expect(container.querySelector('.ph-hero-visual img')).not.toBeNull();
  });

  it('says where the author stopped and continues from that line', async () => {
    const user = userEvent.setup();
    storeProjects([project()]);
    writeLastPosition('first', {
      sceneFile: 'start.txt',
      nodeIndex: 13,
      text: '又是这个点。可这回，钟怎么不响了？',
      character: '陆川',
    });
    render(<ProjectHome />);

    const resume = screen.getByRole('button', { name: '继续' });
    const status = screen.getByText('上次写到').closest('p');
    expect(status).toHaveTextContent('start.txt 第 14 行');
    expect(status).toHaveTextContent('陆川：又是这个点。');
    expect(screen.queryByRole('button', { name: '继续创作' })).not.toBeInTheDocument();

    await user.click(resume);
    expect(navigate).toHaveBeenCalledWith('/editor/first');
  });
});
