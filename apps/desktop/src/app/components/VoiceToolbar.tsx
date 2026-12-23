import type { ReactNode } from 'react';

export function VoiceToolbar<T extends string>({
  title,
  filters,
  filter,
  onFilter,
  mode,
  onMode,
  children,
}: {
  title: string;
  filters: { value: T; label: string; count: number }[];
  filter: T;
  onFilter: (value: T) => void;
  mode: 'scene' | 'character';
  onMode: (value: 'scene' | 'character') => void;
  children: ReactNode;
}) {
  const groupStyle =
    'flex items-center gap-1 rounded border border-border bg-surface-container-low p-0.5';
  const buttonStyle =
    'rounded-sm px-2 py-1 text-[10px] font-semibold transition-colors text-muted-foreground hover:text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground';
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border px-4 py-2">
      <span className="font-mono text-[10px] font-semibold tracking-widest text-on-surface-variant">
        {title}
      </span>
      <div role="group" aria-label={title + '筛选'} className={groupStyle}>
        {filters.map(({ value, label, count }) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => onFilter(value)}
            className={buttonStyle}
          >
            {label} <span aria-hidden="true">({count})</span>
          </button>
        ))}
      </div>
      <div role="group" aria-label="分组方式" className={groupStyle}>
        {(['scene', 'character'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => onMode(value)}
            className={buttonStyle}
          >
            {value === 'scene' ? '按场景' : '按角色'}
          </button>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-3">{children}</div>
    </div>
  );
}
