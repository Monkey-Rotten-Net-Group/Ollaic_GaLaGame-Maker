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
    const row = screen.getByRole('button', { name: /故事开始/ }).closest('[data-cmd-card]')!;
    const run = within(row as HTMLElement).getByRole('button', { name: '同步实时画面到此行' });
    run.focus();
    await user.keyboard('{Enter}');
    expect(onJumpToIndex).toHaveBeenCalledExactlyOnceWith(0);
    expect(props.onSelectNode).not.toHaveBeenCalled();

    const menu = within(row as HTMLElement).getByRole('button', { name: '更多操作' });
    menu.focus();
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('menuitem', { name: '复制' }));
    expect(onCopyNode).toHaveBeenCalledExactlyOnceWith(nodes[0].id);
    expect(props.onSelectNode).not.toHaveBeenCalled();

    fireEvent.click(within(row as HTMLElement).getByText('林夏', { selector: 'span' }));
    expect(props.onSelectNode).toHaveBeenCalledExactlyOnceWith(nodes[0]);
  });

  it('omits line numbers and English command badges in the dual-column script flow', () => {
    renderStream();
    expect(screen.queryByText('01')).not.toBeInTheDocument();
    expect(screen.queryByText('TEXT_CMD')).not.toBeInTheDocument();
    expect(screen.queryByText('BG_LOAD')).not.toBeInTheDocument();
    expect(screen.getByText('背景')).toBeInTheDocument();
    expect(screen.getByText('studio.png')).toBeInTheDocument();
  });

  it('folds leading intro and setVar commands by default and expands them on demand', async () => {
    const user = userEvent.setup();
    const setupNodes: WebGalNode[] = [
      { id: 'intro1', type: 'intro', introLines: ['雨夜开场'], content: '雨夜开场', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'var1', type: 'setVar', varName: 'trust', varValue: '1', content: 'trust=1', flags: [], position: { x: 0, y: 0 }, connections: [] },
      { id: 'var2', type: 'setVar', varName: 'day', varValue: '2', content: 'day=2', flags: [], position: { x: 0, y: 0 }, connections: [] },
      ...nodes,
    ];

    renderStream({ nodes: setupNodes });
    const toggle = screen.getByRole('button', { name: /开场初始化/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('trust = 1')).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('雨夜开场')).toBeInTheDocument();
    expect(screen.getByText('trust = 1')).toBeInTheDocument();
    expect(screen.getByText('day = 2')).toBeInTheDocument();
  });

  it('expands a per-line WebGAL source editor on demand and applies edits', async () => {
    const user = userEvent.setup();
    const onSerializeNode = vi.fn(async () => '林夏:故事开始。;');
    const onApplyNodeSource = vi.fn(async () => {});

    renderStream({ onSerializeNode, onApplyNodeSource });
    const row = screen.getByRole('button', { name: /故事开始/ }).closest('[data-cmd-card]')!;
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'WebGAL 源码' }));

    const input = await screen.findByLabelText('单行 WebGAL 源码');
    await waitFor(() => expect(input).toHaveValue('林夏:故事开始。;'));

    await user.clear(input);
    await user.type(input, '林夏:改写后的台词。;');
    await user.click(screen.getByRole('button', { name: '应用' }));

    await waitFor(() => {
      expect(onApplyNodeSource).toHaveBeenCalledWith('opening', '林夏:改写后的台词。;');
    });
  });

  it('opens and edits a merged continuation line independently via its own source entry or row source button', async () => {
    const user = userEvent.setup();
    const onSerializeNode = vi.fn(async (node: WebGalNode) =>
      node.character ? `${node.character}:${node.content};` : `${node.content};`,
    );
    const onApplyNodeSource = vi.fn(async () => true);

    const { update } = renderStream({
      selectedNode: nodes[3],
      onSerializeNode,
      onApplyNodeSource,
    });

    // Clicking the row-level WebGAL 源码 button while the continuation line is selected opens the continuation line.
    const row = screen.getByRole('button', { name: /来到工作室/ }).closest('[data-cmd-card]')!;
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'WebGAL 源码' }));

    const input = await screen.findByLabelText('单行 WebGAL 源码');
    await waitFor(() => expect(input).toHaveValue('继续创作。;'));

    await user.clear(input);
    await user.type(input, '续接台词已修改。;');
    await user.click(screen.getByRole('button', { name: '应用' }));

    await waitFor(() => {
      expect(onApplyNodeSource).toHaveBeenCalledWith('continuation', '续接台词已修改。;');
    });

    // Dedicated per-continuation-line WebGAL 源码 button also works even when the head line is selected.
    update({ selectedNode: nodes[2] });
    await user.click(screen.getByRole('button', { name: '续接台词 WebGAL 源码' }));
    const contInput = await screen.findByLabelText('单行 WebGAL 源码');
    await waitFor(() => expect(contInput).toHaveValue('继续创作。;'));
  });

  it('rejects multi-line paste and trailing content after semicolon in single-line source editor', async () => {
    const user = userEvent.setup();
    const onSerializeNode = vi.fn(async () => '林夏:故事开始。;');
    const onApplyNodeSource = vi.fn(async () => true);

    renderStream({ onSerializeNode, onApplyNodeSource });
    const row = screen.getByRole('button', { name: /故事开始/ }).closest('[data-cmd-card]')!;
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'WebGAL 源码' }));

    const editor = await screen.findByLabelText('单行 WebGAL 源码');
    await waitFor(() => expect(editor).toHaveValue('林夏:故事开始。;'));

    fireEvent.change(editor, { target: { value: '林夏:你好;保留备注' } });
    await user.click(screen.getByRole('button', { name: '应用' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/分号后/);
    expect(onApplyNodeSource).not.toHaveBeenCalled();

    fireEvent.change(editor, { target: { value: '林夏:第一句;\n林夏:第二句;' } });
    await user.click(screen.getByRole('button', { name: '应用' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/多行/);
    expect(onApplyNodeSource).not.toHaveBeenCalled();
  });

  it('keeps the inline source editor open when onApplyNodeSource returns false (stale edit)', async () => {
    const user = userEvent.setup();
    const onSerializeNode = vi.fn(async () => '林夏:故事开始。;');
    const onApplyNodeSource = vi.fn(async () => false);

    renderStream({ onSerializeNode, onApplyNodeSource });
    const row = screen.getByRole('button', { name: /故事开始/ }).closest('[data-cmd-card]')!;
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'WebGAL 源码' }));

    const editor = await screen.findByLabelText('单行 WebGAL 源码');
    await waitFor(() => expect(editor).toHaveValue('林夏:故事开始。;'));
    await user.click(screen.getByRole('button', { name: '应用' }));

    await waitFor(() => expect(onApplyNodeSource).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('单行 WebGAL 源码')).toBeInTheDocument();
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
