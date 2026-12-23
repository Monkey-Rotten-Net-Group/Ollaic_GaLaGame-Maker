import { CheckSquare, Copy, Music, Square } from 'lucide-react';
import { VoiceToolbar } from './VoiceToolbar';
import { useMemo, useState, type ReactNode } from 'react';
import type { AssetInfo, VoiceAssetCard } from '../lib/assets-ipc';
import type { AudioScene } from '../lib/audio-scenes';
import { groupVocalAssets, toggleSelection } from '../lib/voice-groups';
import { toast } from '../lib/toast';
import { VoiceGroup } from './VoiceGroup';

export function AudioAssetGroups({
  vocal,
  voices,
  effects,
  references,
  searching,
  files,
  allFiles,
  scenes,
  cards,
  children,
}: {
  vocal: boolean;
  voices: Set<string>;
  effects: Set<string>;
  references: { filename: string; exists: boolean }[];
  searching: boolean;
  files: AssetInfo[];
  allFiles: AssetInfo[];
  scenes: AudioScene[];
  cards: VoiceAssetCard[];
  children: (items: AssetInfo[], checkbox: (file: AssetInfo) => ReactNode) => ReactNode;
}) {
  const [mode, setMode] = useState<'scene' | 'character'>('scene');
  const [selected, setSelected] = useState(new Set<string>());
  const [filter, setFilter] = useState<'全部' | '语音' | '音效'>('全部');
  const visible = useMemo(() => {
    if (filter === '全部') return files;
    const names = filter === '语音' ? voices : effects;
    return files.filter((file) => names.has(file.name));
  }, [filter, files, voices, effects]);
  const indexedGroups = useMemo(
    () => (vocal ? groupVocalAssets(allFiles, scenes, cards, mode) : []),
    [allFiles, scenes, cards, mode, vocal],
  );
  const groups = useMemo(() => {
    const matches = new Set(visible.map((file) => file.path));
    return indexedGroups.flatMap(([name, items]) => {
      const matched = items.filter((file) => matches.has(file.path));
      return matched.length ? [[name, matched] as const] : [];
    });
  }, [visible, indexedGroups]);
  if (!vocal) return children(files, () => null);
  const toggle = (ids: string[]) => setSelected((previous) => toggleSelection(previous, ids));
  const names = allFiles.filter((file) => selected.has(file.path)).map((file) => file.name);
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
    <div className="flex min-h-0 flex-1 flex-col bg-surface-container-lowest">
      <VoiceToolbar<typeof filter>
        title="语音 / 音效"
        filter={filter}
        onFilter={setFilter}
        mode={mode}
        onMode={setMode}
        filters={[
          { value: '全部', label: '全部', count: files.length },
          {
            value: '语音',
            label: '语音',
            count: files.filter((file) => voices.has(file.name)).length,
          },
          {
            value: '音效',
            label: '音效',
            count: files.filter((file) => effects.has(file.name)).length,
          },
        ]}
      >
        <button
          type="button"
          disabled={!visible.length}
          onClick={() => toggle(visible.map((file) => file.path))}
          className="flex items-center gap-1 rounded-sm px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
        >
          {visible.length > 0 && visible.every((file) => selected.has(file.path)) ? (
            <CheckSquare className="size-3.5" />
          ) : (
            <Square className="size-3.5" />
          )}
          全选当前
        </button>
        {names.length > 0 && (
          <button
            type="button"
            className="text-[11px] text-muted-foreground hover:text-foreground"
            onClick={() => setSelected(new Set())}
          >
            清空选择
          </button>
        )}
        <button
          type="button"
          disabled={!names.length}
          onClick={copyNames}
          className="flex items-center gap-1.5 rounded-sm bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          <Copy className="size-3.5" />
          复制选中文件名（{names.length}）
        </button>
      </VoiceToolbar>
      <div className="min-h-0 flex-1 overflow-auto">
        {filter !== '语音' && references.length > 0 && (
          <details className="border-b border-border text-xs text-muted-foreground">
            <summary className="cursor-pointer px-4 py-2 hover:bg-surface-container-low">
              剧本引用的音效 · {references.length} 个
              {references.some((ref) => !ref.exists) && (
                <span className="ml-2 text-tertiary">
                  {references.filter((ref) => !ref.exists).length} 个待导入
                </span>
              )}
            </summary>
            <div className="max-h-36 overflow-auto px-4 pb-2">
              {references.map((ref) => (
                <div className="flex items-center gap-2 py-1" key={ref.filename}>
                  <Music className="size-3.5" />
                  <span className="truncate">{ref.filename}</span>
                  <span className={ref.exists ? 'text-primary' : 'text-tertiary'}>
                    {ref.exists ? '已就绪' : '待导入'}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="space-y-1 p-2">
          {!visible.length && (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {searching || filter !== '全部' ? '没有匹配的素材' : '暂无语音 / 音效文件'}
            </p>
          )}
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
      </div>
    </div>
  );
}
