import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllaicTopBar } from './OllaicChrome';

function CurrentPath() {
  return <output data-testid="current-path">{useLocation().pathname}</output>;
}

function renderHeader(onBeforeNavigate?: (action: () => void) => void) {
  return render(
    <MemoryRouter initialEntries={['/editor/project']}>
      <OllaicTopBar projectId="project" activeSection="edit" onBeforeNavigate={onBeforeNavigate} />
      <CurrentPath />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('global topbar', () => {
  it('uses the brand button to return home', async () => {
    const user = userEvent.setup();
    renderHeader();
    await user.click(screen.getByRole('button', { name: /Ollaic GalGame Studio，返回首页/ }));
    expect(screen.getByTestId('current-path')).toHaveTextContent(/^\/$/);
  });

  it('renders quiet saved status when clean', () => {
    render(
      <MemoryRouter initialEntries={['/editor/project']}>
        <OllaicTopBar projectId="project" saveStatus="saved" />
      </MemoryRouter>,
    );
    expect(screen.getByText('已保存')).toBeInTheDocument();
  });

  it('provides a clickable save trigger when content is dirty', async () => {
    const user = userEvent.setup();
    const handleSave = vi.fn();
    render(
      <MemoryRouter initialEntries={['/editor/project']}>
        <OllaicTopBar projectId="project" isDirty onSave={handleSave} />
      </MemoryRouter>,
    );
    const saveTrigger = screen.getByRole('status');
    expect(saveTrigger).toHaveTextContent(/未保存/);
    await user.click(saveTrigger);
    expect(handleSave).toHaveBeenCalledTimes(1);
  });
});

it('keeps file commands, snapshots, source view and autosave reachable in the overflow', async () => {
  const user = userEvent.setup();
  const onImport = vi.fn();
  const onExport = vi.fn();
  const onSnapshots = vi.fn();
  const onScriptViewChange = vi.fn();
  const onAutoSaveChange = vi.fn();
  render(
    <MemoryRouter>
      <OllaicTopBar
        projectId="project"
        onImport={onImport}
        onExport={onExport}
        onSnapshots={onSnapshots}
        onScriptViewChange={onScriptViewChange}
        autoSave
        onAutoSaveChange={onAutoSaveChange}
      />
    </MemoryRouter>,
  );
  for (const [name, callback] of [
    ['导入场景', onImport],
    ['导出场景', onExport],
    ['快照管理', onSnapshots],
  ] as const) {
    await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
    await user.click(screen.getByRole('menuitem', { name }));
    expect(callback).toHaveBeenCalledTimes(1);
  }
  await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
  await user.click(screen.getByRole('menuitem', { name: '脚本源码' }));
  expect(onScriptViewChange).toHaveBeenCalledWith('script');
  await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
  await user.click(screen.getByRole('menuitemcheckbox', { name: '自动保存' }));
  expect(onAutoSaveChange).toHaveBeenCalledWith(false);
});

it('folds undo, redo, scene manager, and settings into the overflow menu', async () => {
  const user = userEvent.setup();
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  const onOpenSceneManager = vi.fn();
  const onSettings = vi.fn();

  render(
    <MemoryRouter>
      <OllaicTopBar
        projectId="project"
        currentFile="start.txt"
        scenes={['start.txt']}
        onUndo={onUndo}
        onRedo={onRedo}
        onOpenSceneManager={onOpenSceneManager}
        onSettings={onSettings}
      />
    </MemoryRouter>,
  );

  expect(screen.getByRole('button', { name: '剧情' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '撤销' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '设置' })).not.toBeInTheDocument();

  for (const [pattern, callback] of [
    [/^撤销/, onUndo],
    [/^重做/, onRedo],
    ['场景管理', onOpenSceneManager],
    ['应用设置', onSettings],
  ] as const) {
    await user.click(screen.getByRole('button', { name: '文件与编辑操作' }));
    await user.click(screen.getByRole('menuitem', { name: pattern }));
    expect(callback).toHaveBeenCalledTimes(1);
  }
});
