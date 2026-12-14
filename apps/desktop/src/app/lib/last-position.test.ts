import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearLastPosition,
  lastPositionStorageKey,
  readLastPosition,
  restoreNodeIndex,
  summarizeLastPosition,
  writeLastPosition,
} from './last-position';

beforeEach(() => {
  localStorage.clear();
});

describe('last position storage', () => {
  it('round-trips the scene, the command index and its text', () => {
    writeLastPosition('proj-1', {
      sceneFile: 'start.txt',
      nodeIndex: 13,
      text: '……刚才也是这个时间。',
      character: '陆川',
    });

    expect(readLastPosition('proj-1')).toEqual({
      sceneFile: 'start.txt',
      nodeIndex: 13,
      text: '……刚才也是这个时间。',
      character: '陆川',
    });
    expect(readLastPosition('proj-2')).toBeNull();
  });

  it.each([
    'not json',
    '{"sceneFile":"start.txt"}',
    '{"sceneFile":"start.txt","nodeIndex":-1,"text":""}',
    '{"sceneFile":"start.txt","nodeIndex":1.5,"text":""}',
    '{"sceneFile":7,"nodeIndex":1,"text":""}',
    '{"sceneFile":"start.txt","nodeIndex":1,"text":null}',
    '{"sceneFile":"start.txt","nodeIndex":1,"text":"","character":3}',
    '[]',
    'null',
  ])('ignores a stored value the editor cannot trust: %s', (stored) => {
    localStorage.setItem(lastPositionStorageKey('proj-1'), stored);
    expect(readLastPosition('proj-1')).toBeNull();
  });

  it('clears a position when its project leaves the library', () => {
    writeLastPosition('proj-1', { sceneFile: 'start.txt', nodeIndex: 0, text: '' });
    clearLastPosition('proj-1');
    expect(readLastPosition('proj-1')).toBeNull();
  });
});

describe('last position summary', () => {
  it('names the scene, the line the editor shows and who speaks', () => {
    expect(
      summarizeLastPosition({
        sceneFile: 'start.txt',
        nodeIndex: 13,
        text: '又是这个点。',
        character: '陆川',
      }),
    ).toEqual({ where: 'start.txt 第 14 行', quote: '陆川：又是这个点。' });
  });

  it('reports a command without story text by position only', () => {
    expect(summarizeLastPosition({ sceneFile: 'end.txt', nodeIndex: 0, text: '  ' })).toEqual({
      where: 'end.txt 第 1 行',
      quote: null,
    });
  });

  it('clips a long line and flattens its whitespace', () => {
    const { quote } = summarizeLastPosition({
      sceneFile: 'start.txt',
      nodeIndex: 0,
      text: `第一句\n  第二句${'话'.repeat(60)}`,
    });
    expect(quote).toMatch(/^第一句 第二句/);
    expect(quote?.endsWith('…')).toBe(true);
    expect(quote?.length).toBeLessThanOrEqual(41);
  });
});

describe('restoring a position', () => {
  it('keeps the index only while it still points at a command of the same scene', () => {
    const position = { sceneFile: 'start.txt', nodeIndex: 2, text: '' };
    expect(restoreNodeIndex(position, 'start.txt', 3)).toBe(2);
    expect(restoreNodeIndex(position, 'other.txt', 3)).toBeNull();
    expect(restoreNodeIndex(position, 'start.txt', 2)).toBeNull();
    expect(restoreNodeIndex(null, 'start.txt', 3)).toBeNull();
  });
});
