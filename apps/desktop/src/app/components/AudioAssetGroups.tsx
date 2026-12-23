import { useMemo, useState, type ReactNode } from 'react';
import type { AssetInfo, VoiceAssetCard } from '../lib/assets-ipc';
import type { WebGalNode } from '../lib/webgal-types';
import { groupVocalAssets, toggleSelection } from '../lib/voice-groups';
import { toast } from '../lib/toast';
import { VoiceGroup } from './VoiceGroup';

export function AudioAssetGroups({
  vocal,
  files,
  scenes,
  cards,
  children,
}: {
  vocal: boolean;
  files: AssetInfo[];
  scenes: { sceneName: string; nodes: WebGalNode[] }[];
  cards: VoiceAssetCard[];
  children: (items: AssetInfo[], checkbox: (file: AssetInfo) => ReactNode) => ReactNode;
}) {
  const [mode, setMode] = useState<'scene' | 'character'>('scene');
  const [selected, setSelected] = useState(new Set<string>());
  const groups = useMemo(
    () => (vocal ? groupVocalAssets(files, scenes, cards, mode) : []),
    [files, scenes, cards, mode, vocal],
  );
  if (!vocal) return children(files, () => null);
  const toggle = (ids: string[]) => setSelected((previous) => toggleSelection(previous, ids));
  const names = files.filter((file) => selected.has(file.path)).map((file) => file.name);
  async function copyNames() {
    try {
      await navigator.clipboard.writeText(names.join('\n'));
      toast.success(`已复制 ${names.length} 个文件名`);
    } catch {
      toast.error('复制文件名失败');
    }
  }
  function checkbox(file: AssetInfo) {
    return (
      <input
        type="checkbox"
        className="size-4 cursor-pointer accent-primary"
        aria-label={`选择 ${file.name}`}
        checked={selected.has(file.path)}
        onClick={(event) => event.stopPropagation()}
        onChange={() => toggle([file.path])}
      />
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(['scene', 'character'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            className="rounded px-3 py-1 hover:bg-secondary aria-pressed:bg-primary/10 aria-pressed:text-primary"
            onClick={() => setMode(value)}
          >
            {value === 'scene' ? '按场景' : '按角色'}
          </button>
        ))}
        <span className="text-muted-foreground">{files.length} 个文件</span>
        {names.length > 0 && (
          <>
            <button type="button" className="ml-auto text-primary" onClick={copyNames}>
              复制选中文件名（{names.length}）
            </button>
            <button type="button" onClick={() => setSelected(new Set())}>
              清空选择
            </button>
          </>
        )}
      </div>
      {groups.map(([name, items]) => (
        <VoiceGroup
          key={`${mode}:${name}`}
          name={name}
          summary={`${items.length} 个文件`}
          ids={items.map((file) => file.path)}
          selected={selected}
          onToggle={toggle}
        >
          {() => children(items, checkbox)}
        </VoiceGroup>
      ))}
    </div>
  );
}
