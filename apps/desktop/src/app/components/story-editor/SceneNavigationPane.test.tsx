import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SceneNavigationPane } from './SceneNavigationPane';

describe('SceneNavigationPane', () => {
  it('renders chapter/scene tree and current scene incoming/outgoing routes', async () => {
    const user = userEvent.setup();
    const onSelectScene = vi.fn();
    const onNewScene = vi.fn();

    render(
      <SceneNavigationPane
        scenes={['start.txt', 'roof.txt', 'station.txt']}
        currentSceneName="roof.txt"
        sceneHeaders={{
          'start.txt': { chapter: '第一章', outline: '清晨教室' },
          'roof.txt': { chapter: '第一章', outline: '午休天台' },
          'station.txt': { chapter: '第二章', outline: '雨夜车站' },
        }}
        sceneLinkMap={{
          'start.txt': [{ target: 'roof.txt', kind: 'choose', label: '去天台' }],
          'roof.txt': [{ target: 'station.txt', kind: 'change' }],
        }}
        onSelectScene={onSelectScene}
        onNewScene={onNewScene}
      />,
    );

    expect(screen.getByText('第一章')).toBeInTheDocument();
    expect(screen.getByText('第二章')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /午休天台/ })).toHaveAttribute('aria-current', 'page');

    const routes = screen.getByRole('region', { name: '本场路线' });
    expect(within(routes).getByText('选项：去天台')).toBeInTheDocument();
    expect(within(routes).getByText('第二章 — 雨夜车站')).toBeInTheDocument();

    await user.click(within(routes).getByRole('button', { name: /第一章 — 清晨教室/ }));
    expect(onSelectScene).toHaveBeenCalledWith('start.txt');

    await user.click(within(routes).getByRole('button', { name: /第二章 — 雨夜车站/ }));
    expect(onSelectScene).toHaveBeenCalledWith('station.txt');

    await user.click(screen.getByRole('button', { name: '新建场次' }));
    expect(onNewScene).toHaveBeenCalledTimes(1);
  });

  it('shows factual empty states when a scene has no incoming or outgoing routes', () => {
    render(
      <SceneNavigationPane
        scenes={['start.txt']}
        currentSceneName="start.txt"
        sceneHeaders={{}}
        sceneLinkMap={{}}
        onSelectScene={vi.fn()}
      />,
    );

    expect(screen.getByText('无前置来路')).toBeInTheDocument();
    expect(screen.getByText('暂无分支出口')).toBeInTheDocument();
  });
});
