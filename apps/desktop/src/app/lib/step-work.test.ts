import { describe, expect, it } from 'vitest';
import { readStepWork } from './step-work';

describe('readStepWork', () => {
  it('reads a plan step as the story text and keeps its downgrade notice', () => {
    const work = readStepWork(
      JSON.stringify({
        synopsis: '午夜站台，检票员递出一张明天的车票。',
        warnings: ['未配置可用的对话模型，已使用本地内容模板'],
        downgrade: 'local-template',
        model: null,
        promptTokens: 12,
      }),
    );
    expect(work).toMatchObject({
      kind: 'synopsis',
      synopsis: '午夜站台，检票员递出一张明天的车票。',
      downgrade: 'local-template',
      model: null,
    });
    expect(work.warnings).toEqual(['未配置可用的对话模型，已使用本地内容模板']);
  });

  it('reads memory as worldbook text and glossary pairs', () => {
    const work = readStepWork(
      JSON.stringify({
        worldbook: '一座维持日常秩序的城市。',
        glossary: { 越界: '承担代价。' },
      }),
    );
    expect(work).toMatchObject({
      kind: 'memory',
      worldbook: '一座维持日常秩序的城市。',
      glossary: [['越界', '承担代价。']],
    });
  });

  it('reads an outline as chapters and routes', () => {
    const work = readStepWork(
      JSON.stringify({
        chapters: [{ id: 'ch1', title: '回声', summary: '日常出现裂口。' }],
        branches: {
          entryScene: 'opening',
          edges: [
            {
              from: 'decision',
              to: 'ending_trust',
              choice: '握住她的手',
              condition: null,
            },
          ],
        },
      }),
    );
    expect(work.kind).toBe('outline');
    if (work.kind !== 'outline') throw new Error('expected an outline');
    expect(work.chapters).toEqual([
      { id: 'ch1', title: '回声', summary: '日常出现裂口。' },
    ]);
    expect(work.routes).toEqual([
      {
        from: 'decision',
        to: 'ending_trust',
        choice: '握住她的手',
        condition: null,
      },
    ]);
  });

  it('reads characters as names', () => {
    const work = readStepWork(
      JSON.stringify({ characters: [{ id: 'protagonist', name: '陆川' }] }),
    );
    expect(work).toMatchObject({
      kind: 'characters',
      characters: [{ id: 'protagonist', name: '陆川' }],
    });
  });

  it('reads dialogue drafts as readable lines', () => {
    const work = readStepWork(
      JSON.stringify({
        sceneDrafts: [
          {
            sceneId: 'opening',
            title: '听见回声',
            beatCount: 10,
            excerpt: '放学铃响过很久。',
          },
        ],
      }),
    );
    expect(work).toMatchObject({
      kind: 'sceneDrafts',
      drafts: [
        {
          sceneId: 'opening',
          title: '听见回声',
          beatCount: 10,
          excerpt: '放学铃响过很久。',
        },
      ],
    });
  });

  it('reads written scene files', () => {
    const work = readStepWork(
      JSON.stringify({
        scenes: [{ name: 'start.txt', contentRef: 'game/scene/start.txt' }],
      }),
    );
    expect(work).toMatchObject({
      kind: 'scenes',
      files: [{ name: 'start.txt', contentRef: 'game/scene/start.txt' }],
    });
  });

  it('reads an asset plan as needs without exposing the prompt as the headline', () => {
    const work = readStepWork(
      JSON.stringify({
        assetPlan: [
          {
            id: 'bg_opening',
            kind: 'background',
            targetStem: 'bg_opening',
            prompt: '日系二次元视觉小说背景',
            sceneRef: 'opening',
            characterRef: null,
            emotion: null,
          },
        ],
      }),
    );
    expect(work.kind).toBe('assetPlan');
    if (work.kind !== 'assetPlan') throw new Error('expected an asset plan');
    expect(work.needs).toEqual([
      {
        id: 'bg_opening',
        kind: 'background',
        targetStem: 'bg_opening',
        prompt: '日系二次元视觉小说背景',
        sceneRef: 'opening',
        characterRef: null,
        emotion: null,
      },
    ]);
  });

  it('leaves the asset queue to the task list', () => {
    expect(
      readStepWork(JSON.stringify({ assetQueue: { tasks: [] } })).kind,
    ).toBe('assetQueue');
  });

  it('reports missing, plain, and unknown output honestly', () => {
    expect(readStepWork(null).kind).toBe('empty');
    expect(readStepWork('').kind).toBe('empty');
    expect(readStepWork('plain text fallback')).toMatchObject({
      kind: 'text',
      text: 'plain text fallback',
    });
    expect(readStepWork('{"unexpected":true}').kind).toBe('unreadable');
    expect(readStepWork('{"assetPlan":[{"id":1}]}').kind).toBe('unreadable');
  });
});
