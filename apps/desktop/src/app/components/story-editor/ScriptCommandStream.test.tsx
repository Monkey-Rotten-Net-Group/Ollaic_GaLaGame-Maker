import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebGalNode } from '../../lib/webgal-types';
import { ScriptCommandStream } from './ScriptCommandStream';

const nodes: WebGalNode[] = [
  { id: 'opening', type: 'dialogue', character: '林夏', content: '故事开始。', flags: [], position: { x: 0, y: 0 }, connections: [] },
  { id: 'background', type: 'changeBg', asset: 'studio.png', content: '', flags: [], position: { x: 0, y: 0 }, connections: [] },
  { id: 'next', type: 'dialogue', character: '林夏', content: '来到工作室。', flags: [], position: { x: 0, y: 0 }, connections: [] },
  { id: 'continuation', type: 'dialogue', content: '继续创作。', flags: [], position: { x: 0, y: 0 }, connections: [] },
];

function renderStream(overrides: Partial<ComponentProps<typeof ScriptCommandStream>> = {}) {
  const props: ComponentProps<typeof ScriptCommandStream> = {
    nodes,
    selectedNode: null,
    currentSceneName: 'start.txt',
    displayMode: 'compact',
    onSelectNode: vi.fn(),
    onInsertNode: vi.fn(),
    ...overrides,
  };
  const view = (next: typeof props) => (
    <DndProvider backend={HTML5Backend}><ScriptCommandStream {...next} /></DndProvider>
  );
  const result = render(view(props));
  return {
    ...result,
    props,
    update: (next: Partial<typeof props>) => {
      Object.assign(props, next);
      result.rerender(view(props));
    },
  };
}

function openingHeader() {
  return screen.getByText('序幕 · 开场').closest('.group')!;
}

describe('ScriptCommandStream reveal request', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  let scrollIntoView: ReturnType<typeof makeScrollIntoView>;

  function makeScrollIntoView() {
    return vi.fn((_options?: boolean | ScrollIntoViewOptions) => {});
  }

  beforeEach(() => {
    scrollIntoView = makeScrollIntoView();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  afterEach(() => {
    if (originalScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView;
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('scrolls the requested command into view once per request', async () => {
    const { update } = renderStream({ selectedNode: nodes[2] });
    expect(scrollIntoView).not.toHaveBeenCalled();

    update({ revealRequest: { nodeId: 'next', token: 1 } });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.instances[0]).toBe(document.querySelector('[data-node-id="next"]'));

    update({ nodes: nodes.map((node) => ({ ...node })) });
    await Promise.resolve();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    update({ revealRequest: { nodeId: 'next', token: 2 } });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
  });

  it('reveals a continuation line the head card absorbed', async () => {
    const { update } = renderStream({ selectedNode: nodes[3] });
    update({ revealRequest: { nodeId: 'continuation', token: 1 } });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.instances[0]).toBe(
      document.querySelector('[data-node-id="continuation"]'),
    );
  });
});

describe('ScriptCommandStream compact view', () => {
  it('clears section collapse state when switching scenes', async () => {
    const user = userEvent.setup();
    const { update } = renderStream();
    await user.click(openingHeader());
    expect(screen.queryByRole('button', { name: /故事开始/ })).not.toBeInTheDocument();

    update({ currentSceneName: 'single.txt', nodes: [nodes[0]] });
    expect(screen.getByRole('button', { name: /故事开始/ })).toBeVisible();
    expect(screen.queryByText('全部展开')).not.toBeInTheDocument();

    update({ currentSceneName: 'another.txt', nodes });
    expect(screen.getByRole('button', { name: /故事开始/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /来到工作室/ })).toBeVisible();
  });

  it('keeps a lone section visible when editing removes the other sections', async () => {
    const user = userEvent.setup();
    const { update } = renderStream();
    await user.click(openingHeader());
    update({ nodes: [nodes[0]] });
    expect(screen.getByRole('button', { name: /故事开始/ })).toBeVisible();
  });

  it('preserves manual collapse and collapse-all after selecting a command', async () => {
    const user = userEvent.setup();
    const { update } = renderStream({ selectedNode: nodes[0] });
    await user.click(openingHeader());
    expect(screen.queryByRole('button', { name: /故事开始/ })).not.toBeInTheDocument();

    // Editing creates new node objects; it should not reveal the same selection.
    const editedNodes = nodes.map((node) => ({ ...node }));
    update({ nodes: editedNodes, selectedNode: editedNodes[0] });
    expect(screen.queryByRole('button', { name: /故事开始/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '全部展开' }));
    await user.click(screen.getByRole('button', { name: '全部折叠' }));
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /来到工作室/ })).not.toBeInTheDocument();
  });

  it('reveals a new selection, including continuation lines and selection within the same section', async () => {
    const user = userEvent.setup();
    const { update } = renderStream({ selectedNode: nodes[0] });
    await user.click(screen.getByRole('button', { name: '全部折叠' }));
    update({ selectedNode: nodes[3] });
    expect(screen.getByRole('button', { name: /继续创作/, pressed: true })).toBeVisible();
    expect(screen.queryByRole('button', { name: /故事开始/ })).not.toBeInTheDocument();

    await user.click(screen.getByText(/小节 1 · studio/));
    expect(screen.queryByRole('button', { name: /继续创作/ })).not.toBeInTheDocument();
    update({ selectedNode: nodes[2] });
    expect(screen.getByRole('button', { name: /来到工作室/, pressed: true })).toBeVisible();
  });

  it('temporarily reveals search results without undoing manual collapse', async () => {
    const user = userEvent.setup();
    const { update } = renderStream({ selectedNode: nodes[0] });
    await user.click(openingHeader());
    update({ searchQuery: '故事' });
    expect(screen.getByRole('button', { name: /故事开始/ })).toBeVisible();
    update({ searchQuery: '' });
    expect(screen.queryByRole('button', { name: /故事开始/ })).not.toBeInTheDocument();
    update({ searchQuery: '工作室' });
    expect(screen.getByRole('button', { name: /来到工作室/ })).toBeVisible();
    update({ searchQuery: '' });
    expect(screen.queryByRole('button', { name: /故事开始/ })).not.toBeInTheDocument();
  });

  it.each(['{Enter}', ' '])('selects commands and continuation lines with %s', async (key) => {
    const user = userEvent.setup();
    const { props } = renderStream();
    const command = screen.getByRole('button', { name: /故事开始/ });
    for (let i = 0; document.activeElement !== command && i < 20; i++) await user.tab();
    expect(command).toHaveFocus();
    await user.keyboard(key);
    expect(props.onSelectNode).toHaveBeenCalledExactlyOnceWith(nodes[0]);

    const continuation = screen.getByRole('button', { name: /继续创作/ });
    continuation.focus();
    await user.keyboard(key);
    expect(props.onSelectNode).toHaveBeenLastCalledWith(nodes[3]);
    expect(props.onSelectNode).toHaveBeenCalledTimes(2);
  });

  it('keeps run and menu actions independent of command selection', async () => {
    const user = userEvent.setup();
    const onJumpToIndex = vi.fn();
    const onCopyNode = vi.fn();
    const { props } = renderStream({ onJumpToIndex, onCopyNode });
    const run = screen.getByRole('button', { name: '运行到此处第 1 行' });
    run.focus();
    await user.keyboard('{Enter}');
    expect(onJumpToIndex).toHaveBeenCalledExactlyOnceWith(0);
    expect(props.onSelectNode).not.toHaveBeenCalled();

    const row = screen.getByRole('button', { name: /故事开始/ }).closest('[data-cmd-card]')!;
    const menu = within(row as HTMLElement).getByRole('button', { name: '更多操作' });
    menu.focus();
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('menuitem', { name: '复制' }));
    expect(onCopyNode).toHaveBeenCalledExactlyOnceWith(nodes[0].id);
    expect(props.onSelectNode).not.toHaveBeenCalled();

    fireEvent.click(within(row as HTMLElement).getByText('林夏', { selector: 'span' }));
    expect(props.onSelectNode).toHaveBeenCalledExactlyOnceWith(nodes[0]);
  });
});
describe('ScriptCommandStream production comments', () => {
  const productionNodes: WebGalNode[] = [
    {
      id: 'c1',
      type: 'comment',
      content: 'Ollaic Agent scene: opening',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: 'd1',
      type: 'dialogue',
      character: '陆川',
      content: '……',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: 'c2',
      type: 'comment',
      content: 'ollaic-asset-task: bg_opening.png',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: 'bg',
      type: 'changeBg',
      asset: 'bg_opening.png',
      content: '',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
    {
      id: 'd2',
      type: 'dialogue',
      character: '陆川',
      content: '检票了。',
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    },
  ];

  it('folds production comments by default and reveals them on demand', async () => {
    const user = userEvent.setup();
    renderStream({ nodes: productionNodes });
    expect(screen.queryByText(/Ollaic Agent scene/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ollaic-asset-task/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /本场有 2 条制作注释/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /本场有 2 条制作注释/ }));
    expect(screen.getByText(/Ollaic Agent scene/)).toBeInTheDocument();
    expect(screen.getByText(/ollaic-asset-task/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /本场有 2 条制作注释/ }));
    expect(screen.queryByText(/Ollaic Agent scene/)).not.toBeInTheDocument();
  });

  it('never names a section after a production comment', async () => {
    const user = userEvent.setup();
    renderStream({ nodes: productionNodes });
    await user.click(screen.getByRole('button', { name: /本场有 2 条制作注释/ }));
    expect(screen.getByText(/小节 1 · bg opening/)).toBeInTheDocument();
    expect(screen.queryByText(/Ollaic Agent scene: opening/)).toBeInTheDocument();
  });

  it('keeps an author comment visible and searchable', () => {
    const { update } = renderStream({
      nodes: [
        ...productionNodes,
        {
          id: 'c3',
          type: 'comment',
          content: '作者备注：这里放慢',
          flags: [],
          position: { x: 0, y: 0 },
          connections: [],
        },
      ],
    });
    expect(screen.getByText(/作者备注/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /本场有 2 条制作注释/ })).toBeInTheDocument();

    update({ searchQuery: 'asset-task' });
    expect(screen.getByText(/ollaic-asset-task/)).toBeInTheDocument();
    expect(screen.queryByText(/作者备注/)).not.toBeInTheDocument();
  });
});

describe('ScriptCommandStream semantic sections and controls', () => {
  it('splits single-background scenes on section comments and label nodes and supports collapsing', async () => {
    const user = userEvent.setup();
    const semanticNodes: WebGalNode[] = [
      { id: 'd1', type: 'dialogue', character: '林夏', content: '开场对白。', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'sec1', type: 'comment', content: '小节：天台告白', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'd2', type: 'dialogue', character: '林夏', content: '风很大。', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'lbl1', type: 'label', labelName: 'branch_a', content: 'branch_a', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'd3', type: 'dialogue', character: '陆川', content: '分支台词。', flags: [], position: { x: 0, y: 0 }, connections: [] },
    ];
    renderStream({ nodes: semanticNodes });

    expect(screen.getByText('3 个小节')).toBeInTheDocument();
    expect(screen.getByText('天台告白')).toBeInTheDocument();
    expect(screen.getByText('标签 · branch_a')).toBeInTheDocument();

    await user.click(screen.getByText('天台告白').closest('.group')!);
    expect(screen.queryByRole('button', { name: /风很大/ })).not.toBeInTheDocument();
    // Partially collapsed exposes both expand-all and collapse-all controls.
    expect(screen.getByRole('button', { name: '全部展开' })).toBeVisible();
    expect(screen.getByRole('button', { name: '全部折叠' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: '全部折叠' }));
    expect(screen.queryByRole('button', { name: /分支台词/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '全部折叠' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部展开' })).toBeVisible();
  });

  it('attaches a following changeBg to an explicit section comment without duplicating sections and numbers sequentially', () => {
    const bgNodes: WebGalNode[] = [
      { id: 'bg1', type: 'changeBg', asset: 'room.png', content: '', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'd1', type: 'dialogue', character: '林夏', content: '房间里。', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'bg2', type: 'changeBg', asset: 'street.png', content: '', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'd2', type: 'dialogue', character: '林夏', content: '街上。', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'sec2', type: 'comment', content: '# 尾声', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'lbl2', type: 'label', labelName: 'ending', content: 'ending', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'bg3', type: 'changeBg', asset: 'sunset.png', content: '', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'd3', type: 'dialogue', character: '林夏', content: '夕阳。', flags: [], position: { x: 0, y: 0 }, connections: [] },
    ];
    renderStream({ nodes: bgNodes });

    expect(screen.getByText('3 个小节')).toBeInTheDocument();
    expect(screen.getByText('小节 1 · room')).toBeInTheDocument();
    expect(screen.getByText('小节 2 · street')).toBeInTheDocument();
    const endingHeader = screen.getByText('尾声').closest('.group') as HTMLElement;
    expect(endingHeader).toBeInTheDocument();
    expect(within(endingHeader).getByText('sunset.png')).toBeInTheDocument();
  });

  it('inserts a section divider comment above the chosen row from the row menu', async () => {
    const user = userEvent.setup();
    const onInsertNode = vi.fn();
    renderStream({ onInsertNode });

    const row = screen.getByRole('button', { name: /来到工作室/ }).closest('[data-cmd-card]')!;
    await user.click(within(row as HTMLElement).getByRole('button', { name: '更多操作' }));
    await user.click(screen.getByRole('menuitem', { name: '插入小节分隔' }));

    expect(onInsertNode).toHaveBeenCalledExactlyOnceWith('comment', 2, '小节：新小节');
  });
});
