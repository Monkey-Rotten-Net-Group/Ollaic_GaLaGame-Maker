import { describe, expect, it } from 'vitest';
import {
  assetCoverage,
  briefDeviation,
  producedStoryText,
  runLabel,
  scriptCoverage,
  stepTruth,
  textPlayability,
} from './production-status';

const plan = {
  prompt: '《明天的车票》：午夜站台，检票员递给主角一张印着明天日期的车票。选择「上车」或「留在站台查电子钟」，两条路线各有线索，最后汇合。',
  scenes: ['start.txt'],
  scenePlans: [
    { id: 'opening', file: 'start.txt', title: '听见回声' },
    { id: 'decision', file: 'decision.txt', title: '锚点选择' },
    { id: 'ending_trust', file: 'ending_trust.txt', title: '共同承担', isEnding: true },
  ],
  branches: {
    entryScene: 'opening',
    edges: [
      { from: 'opening', to: 'decision', choice: null },
      { from: 'decision', to: 'ending_trust', choice: '握住她的手' },
    ],
  },
  sceneDrafts: [
    {
      sceneId: 'opening',
      beats: [{ speaker: '陆川', text: '……刚才也是这个时间。可钟声为什么停了？' }],
    },
  ],
};

describe('stepTruth', () => {
  it('never calls a downgraded success done', () => {
    expect(
      stepTruth({
        status: 'succeeded',
        output: JSON.stringify({ downgrade: 'local-template' }),
        history: [],
      }),
    ).toEqual({ level: 'needsReview', label: '降级样例，需确认' });
  });

  it('reads the downgrade from run history when the output is gone', () => {
    expect(
      stepTruth({
        status: 'succeeded',
        output: null,
        history: [{ downgrade: 'local-template' }],
      }).level,
    ).toBe('needsReview');
  });

  it('keeps a clean success as done', () => {
    expect(
      stepTruth({ status: 'succeeded', output: '{"synopsis":"x"}', history: [] }),
    ).toEqual({ level: 'done', label: '已完成' });
  });

  it('passes non-success statuses through', () => {
    expect(stepTruth({ status: 'failed', history: [] }).label).toBe('失败');
    expect(stepTruth({ status: 'running', history: [] }).level).toBe('running');
  });
});

describe('runLabel', () => {
  it('says the run finished and how much of it is a downgraded sample', () => {
    const steps = [
      { status: 'succeeded' as const, history: [{ downgrade: 'local-template' }] },
      { status: 'succeeded' as const, history: [] },
    ];
    expect(runLabel('completed', steps)).toBe('已跑完 · 含 1 个降级样例');
    expect(runLabel('completed', [{ status: 'succeeded', history: [] }])).toBe('已跑完');
    expect(runLabel('running', steps)).toBe('生产中');
  });
});

describe('scriptCoverage', () => {
  it('counts scenes that have a written script file', () => {
    expect(scriptCoverage(plan)).toMatchObject({ drafted: 1, total: 3 });
    expect(scriptCoverage(plan).missingTitles).toEqual(['锚点选择', '共同承担']);
  });
});

describe('textPlayability', () => {
  it('is not playable while a reachable scene has no script', () => {
    const result = textPlayability(plan);
    expect(result.playable).toBe(false);
    expect(result.reason).toBe('2 场还没有剧本');
  });

  it('is playable once every reachable scene has a script and an ending is reachable', () => {
    const result = textPlayability({
      ...plan,
      scenes: ['start.txt', 'decision.txt', 'ending_trust.txt'],
    });
    expect(result.playable).toBe(true);
    expect(result.reachableEndings).toBe(1);
  });

  it('is not playable when no ending can be reached from the entry scene', () => {
    const result = textPlayability({
      ...plan,
      scenes: ['start.txt', 'decision.txt', 'ending_trust.txt'],
      branches: { entryScene: 'opening', edges: [{ from: 'opening', to: 'decision' }] },
    });
    expect(result.playable).toBe(false);
    expect(result.reason).toBe('从起点走不到任何结局');
  });

  it('is not playable without a scene plan', () => {
    expect(textPlayability({ ...plan, scenePlans: [] }).playable).toBe(false);
  });
});

describe('assetCoverage', () => {
  const tasks = [
    { id: 'figure_protagonist_default', kind: 'figure', targetStem: 'protagonist_default' },
    { id: 'bg_opening', kind: 'background', targetStem: 'bg_opening' },
    { id: 'bgm_main_theme', kind: 'bgm', targetStem: 'bgm_main_theme' },
  ];

  it('counts only files that exist in the asset directory', () => {
    const coverage = assetCoverage(tasks, {
      figure: [],
      background: [],
      bgm: ['bgm_main_theme.wav'],
    });
    expect(coverage.ready).toBe(1);
    expect(coverage.total).toBe(3);
    expect(coverage.missing.map((task) => task.id)).toEqual([
      'figure_protagonist_default',
      'bg_opening',
    ]);
  });

  it('accepts a bound file whose name differs from the planned stem', () => {
    const coverage = assetCoverage(
      [{ id: 'bgm', kind: 'bgm', targetStem: 'bgm_main_theme', assetFile: 'theme-import.mp3' }],
      { bgm: ['theme-import.mp3'] },
    );
    expect(coverage.ready).toBe(1);
  });

  it('does not count a bound file that is missing on disk', () => {
    const coverage = assetCoverage(
      [{ id: 'bgm', kind: 'bgm', targetStem: 'bgm_main_theme', assetFile: 'theme-import.mp3' }],
      { bgm: [] },
    );
    expect(coverage.ready).toBe(0);
  });
});

describe('briefDeviation', () => {
  it('lists brief clauses that never reach the script', () => {
    const produced = producedStoryText(plan);
    const deviation = briefDeviation(plan.prompt, produced);
    expect(deviation.lost).toContain('午夜站台');
    expect(deviation.lost).toContain('检票员递给主角一张印着明天日期的车票');
    expect(deviation.total).toBeGreaterThan(0);
  });

  it('keeps clauses the script actually uses', () => {
    const deviation = briefDeviation(
      '午夜站台，检票员递给主角一张车票。',
      '检票员把车票递给我：站台已经没人了。',
    );
    expect(deviation.lost).toEqual([]);
  });

  it('has nothing to compare without a brief', () => {
    expect(briefDeviation('', '任意内容')).toEqual({ lost: [], total: 0, kept: 0 });
  });
});
