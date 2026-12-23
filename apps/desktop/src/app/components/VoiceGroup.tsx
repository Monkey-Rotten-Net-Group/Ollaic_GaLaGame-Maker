import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export function VoiceGroup({
  name,
  summary,
  ids,
  selected,
  onToggle,
  children,
}: {
  name: string;
  summary: string;
  ids: string[];
  selected: Set<string>;
  onToggle: (ids: string[]) => void;
  children: () => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const count = ids.filter((id) => selected.has(id)).length;
  return (
    <section>
      <div className="flex items-center gap-2 rounded border border-border bg-surface-container-low px-3">
        {ids.length > 0 && (
          <input
            type="checkbox"
            aria-label={`全选 ${name}`}
            ref={(el) => {
              if (el) el.indeterminate = count > 0 && count < ids.length;
            }}
            checked={count === ids.length}
            onChange={() => onToggle(ids)}
            className="size-4 shrink-0 cursor-pointer accent-primary"
          />
        )}
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left text-sm"
        >
          {expanded ? (
            <ChevronDown className="size-4 shrink-0" />
          ) : (
            <ChevronRight className="size-4 shrink-0" />
          )}
          <span className="truncate font-semibold" title={name}>
            {name}
          </span>
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{summary}</span>
          {count > 0 && <span className="shrink-0 text-xs text-primary">已选 {count}</span>}
        </button>
      </div>
      {expanded && <div className="py-2">{children()}</div>}
    </section>
  );
}
