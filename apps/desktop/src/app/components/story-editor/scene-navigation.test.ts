import { describe, expect, it } from 'vitest';
import { buildChapterSceneTree, computeSceneRoutes } from './scene-navigation';

describe('buildChapterSceneTree', () => {
  it('groups scenes by chapter header while preserving order', () => {
    const groups = buildChapterSceneTree(
      ['start.txt', 'roof.txt', 'station.txt', 'ending.txt'],
      {
        'start.txt': { chapter: '第一章', outline: '清晨教室' },
        'roof.txt': { chapter: '第一章', outline: '午休天台' },
        'station.txt': { chapter: '第二章', outline: '雨夜车站' },
      },
    );

    expect(groups).toHaveLength(3);
    expect(groups[0]).toMatchObject({
      chapter: '第一章',
      scenes: [
        { file: 'start.txt', title: '清晨教室' },
        { file: 'roof.txt', title: '午休天台' },
      ],
    });
    expect(groups[1]).toMatchObject({
      chapter: '第二章',
      scenes: [{ file: 'station.txt', title: '雨夜车站' }],
    });
    expect(groups[2]).toMatchObject({
      chapter: null,
      scenes: [{ file: 'ending.txt', title: 'ending.txt' }],
    });
  });
});

describe('computeSceneRoutes', () => {
  it('derives incoming and outgoing routes for the active scene', () => {
    const linkMap = {
      'start.txt': [
        { target: 'roof.txt', kind: 'choose' as const, label: '去天台' },
        { target: 'library.txt', kind: 'choose' as const, label: '去图书馆' },
      ],
      'roof.txt': [
        { target: 'station.txt', kind: 'change' as const },
        { target: 'missing.txt', kind: 'choose' as const, label: '隐藏线' },
      ],
    };
    const headers = {
      'start.txt': { chapter: '第一章', outline: '清晨教室' },
      'roof.txt': { chapter: '第一章', outline: '午休天台' },
      'station.txt': { chapter: '第二章', outline: '雨夜车站' },
    };

    const { incoming, outgoing } = computeSceneRoutes(
      'roof.txt',
      linkMap,
      headers,
      ['start.txt', 'roof.txt', 'station.txt'],
    );

    expect(incoming).toEqual([
      {
        scene: 'start.txt',
        displayName: '第一章 — 清晨教室',
        kind: 'choose',
        label: '去天台',
        exists: true,
      },
    ]);
    expect(outgoing).toEqual([
      {
        scene: 'station.txt',
        displayName: '第二章 — 雨夜车站',
        kind: 'change',
        label: undefined,
        exists: true,
      },
      {
        scene: 'missing.txt',
        displayName: 'missing.txt',
        kind: 'choose',
        label: '隐藏线',
        exists: false,
      },
    ]);
  });
});
