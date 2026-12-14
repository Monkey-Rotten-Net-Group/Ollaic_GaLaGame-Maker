import { AlertTriangle } from 'lucide-react';
import { assetCoverage, type AssetInventory } from '../../lib/production-status';
import type { AssetNeed, StepWork } from '../../lib/step-work';

const ASSET_KIND_LABELS: Record<string, string> = {
  background: '背景',
  figure: '立绘',
  bgm: '音乐',
  sfx: '音效',
  tts: '配音',
};

function assetKindLabel(kind: string): string {
  return ASSET_KIND_LABELS[kind] ?? kind;
}

function AssetNeeds({ needs, inventory }: { needs: AssetNeed[]; inventory: AssetInventory }) {
  const missing = new Set(
    assetCoverage(
      needs.map((need) => ({
        id: need.id,
        kind: need.kind,
        targetStem: need.targetStem,
      })),
      inventory,
    ).missing.map((task) => task.id),
  );
  return (
    <ol className="divide-y divide-border border border-border" aria-label="素材需求">
      {needs.map((need) => (
        <li key={need.id} className="space-y-1.5 bg-surface-container-lowest p-2.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <strong className="min-w-0 flex-1 truncate" title={need.targetStem}>
              {need.targetStem}
            </strong>
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {assetKindLabel(need.kind)}
            </span>
            <span
              className={
                missing.has(need.id)
                  ? 'shrink-0 text-[10px] text-amber-700 dark:text-amber-300'
                  : 'shrink-0 text-[10px] text-emerald-700 dark:text-emerald-400'
              }
            >
              {missing.has(need.id) ? '缺文件' : '已有素材'}
            </span>
          </div>
          <details>
            <summary className="cursor-pointer text-[11px] text-muted-foreground">
              生成提示词
            </summary>
            <p className="mt-1 break-words leading-5 text-foreground/85">{need.prompt}</p>
          </details>
        </li>
      ))}
    </ol>
  );
}

/**
 * What a step produced, in the form the author reviews. The raw JSON stays in
 * the technical details; an output this view cannot read says so.
 */
export function StepWorkView({
  work,
  assetInventory = {},
}: {
  work: StepWork;
  assetInventory?: AssetInventory;
}) {
  const notices = (
    <>
      {work.downgrade && (
        <p
          role="status"
          className="flex items-start gap-2 border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>本地模板降级样例，需确认后再采用（{work.downgrade}）。</span>
        </p>
      )}
      {work.warnings.length > 0 && (
        <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">
          {work.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
    </>
  );

  const body = (() => {
    switch (work.kind) {
      case 'empty':
        return <p className="text-xs text-muted-foreground">暂无产出</p>;
      case 'text':
        return <p className="whitespace-pre-wrap break-words text-xs leading-5">{work.text}</p>;
      case 'unreadable':
        return (
          <p className="text-xs text-muted-foreground">
            这一步的输出无法直接阅读，请到技术详情查看原始数据。
          </p>
        );
      case 'synopsis':
        return <p className="break-words text-xs leading-5">{work.synopsis}</p>;
      case 'memory':
        return (
          <div className="space-y-2 text-xs">
            <p className="break-words leading-5">{work.worldbook}</p>
            {work.glossary.length > 0 && (
              <dl className="space-y-1">
                {work.glossary.map(([term, definition]) => (
                  <div key={term} className="flex gap-2">
                    <dt className="shrink-0 font-semibold text-foreground">{term}</dt>
                    <dd className="text-foreground/85">{definition}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        );
      case 'outline':
        return (
          <div className="space-y-2 text-xs">
            <ol className="space-y-1.5">
              {work.chapters.map((chapter) => (
                <li key={chapter.id} className="border-l-2 border-border pl-2">
                  <p className="font-semibold text-foreground">{chapter.title}</p>
                  <p className="text-foreground/85">{chapter.summary}</p>
                </li>
              ))}
            </ol>
            {work.routes.length > 0 && (
              <ul className="space-y-1 text-muted-foreground">
                {work.routes.map((route, index) => (
                  <li key={`${route.from}-${route.to}-${index}`}>
                    {route.from} → {route.to}
                    {route.choice ? `（${route.choice}）` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      case 'characters':
        return (
          <ul className="flex flex-wrap gap-1.5 text-xs">
            {work.characters.map((character) => (
              <li
                key={character.id}
                className="border border-border bg-surface-container-low px-2 py-1"
              >
                {character.name}
              </li>
            ))}
          </ul>
        );
      case 'sceneDrafts':
        return (
          <ol className="space-y-1.5 text-xs">
            {work.drafts.map((draft) => (
              <li key={draft.sceneId} className="border-l-2 border-border pl-2">
                <p className="font-semibold text-foreground">
                  {draft.title} · {draft.beatCount} 句
                </p>
                <p className="text-foreground/85">{draft.excerpt}</p>
              </li>
            ))}
          </ol>
        );
      case 'scenes':
        return (
          <ul className="space-y-1 font-mono-family text-[11px] text-foreground/85">
            {work.files.map((file) => (
              <li key={file.name}>{file.name}</li>
            ))}
          </ul>
        );
      case 'assetPlan':
        return <AssetNeeds needs={work.needs} inventory={assetInventory} />;
      case 'assetQueue':
        return null;
    }
  })();

  return (
    <div className="space-y-3">
      {notices}
      {body}
    </div>
  );
}
