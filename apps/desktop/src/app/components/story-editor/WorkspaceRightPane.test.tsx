import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { WebGalNode } from '../../lib/webgal-types';
import { WorkspaceRightPane } from './WorkspaceRightPane';

const sampleNode: WebGalNode = {
  id: 'd1',
  type: 'dialogue',
  character: '林夏',
  content: '今晚的雨真大。',
  flags: [],
  position: { x: 0, y: 0 },
  connections: [],
};

describe('WorkspaceRightPane', () => {
  it('renders the persistent preview slot and defaults to the 立绘与演出 tab', () => {
    render(
      <WorkspaceRightPane
        previewSlot={<div data-testid="live-preview">16:9 实时画面</div>}
        selectedNode={sampleNode}
        onUpdateNode={vi.fn()}
        onDeleteNode={vi.fn()}
        characterNames={['林夏']}
        characters={[]}
        scenes={['start.txt']}
        sceneHeaders={{}}
      />,
    );

    expect(screen.getByTestId('live-preview')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '立绘与演出' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('对话内容')).toHaveValue('今晚的雨真大。');
  });

  it('shows factual empty state when no node is selected and switches reserved co-creation tabs', async () => {
    const user = userEvent.setup();
    const onOpenMemory = vi.fn();
    const onOpenAgent = vi.fn();

    render(
      <WorkspaceRightPane
        previewSlot={<div>实时画面</div>}
        selectedNode={null}
        onUpdateNode={vi.fn()}
        onDeleteNode={vi.fn()}
        characterNames={[]}
        characters={[]}
        scenes={['start.txt']}
        sceneHeaders={{}}
        onOpenMemory={onOpenMemory}
        onOpenAgent={onOpenAgent}
      />,
    );

    expect(screen.getByText(/在中栏选中任意台词或演出行/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: '故事记忆' }));
    await user.click(screen.getByRole('button', { name: '打开项目记忆' }));
    expect(onOpenMemory).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('tab', { name: '局部改写' }));
    await user.click(screen.getByRole('button', { name: '打开 AI 助手' }));
    expect(onOpenAgent).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('tab', { name: '写作技能' }));
    expect(screen.getByText('写作技能上下文位')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: '角色试戏' }));
    expect(screen.getByText('角色试戏上下文位')).toBeInTheDocument();
  });
});
