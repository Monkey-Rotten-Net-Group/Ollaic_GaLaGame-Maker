import { describe, expect, it } from 'vitest';
import { groupVocalAssets, toggleSelection } from './voice-groups';

describe('vocal library grouping', () => {
  it('deduplicates scene references and preserves selection across overlapping groups', () => {
    const files = ['line.wav', 'bell.wav', 'free.wav'].map((name) => ({
      name,
      path: name,
      extension: 'wav',
      category: 'vocal',
      size: 100,
    }));
    const base = { flags: [], connections: [], position: { x: 0, y: 0 } };
    const line = {
      ...base,
      type: 'dialogue' as const,
      id: '1',
      content: 'Hi',
      voice: 'line.wav',
      character: 'Alice',
    };
    const effect = { ...base, type: 'playEffect' as const, id: '2', content: 'bell.wav' };
    const scenes = [
      { sceneName: 'one.txt', nodes: [line, effect, effect] },
      { sceneName: 'two.txt', nodes: [line] },
    ];
    const groups = new Map(groupVocalAssets(files, scenes, [], 'scene'));
    expect(groups.get('one.txt')).toEqual(files.slice(0, 2));
    expect(groups.get('two.txt')).toEqual([files[0]]);
    expect(groups.get('未关联场景')).toEqual([files[2]]);
    const byCharacter = new Map(groupVocalAssets(files, scenes, [], 'character'));
    expect(byCharacter.get('Alice')).toEqual([files[0]]);
    expect(byCharacter.get('音效')).toEqual([files[1]]);
    const selected = toggleSelection(new Set(['line.wav']), ['line.wav', 'bell.wav']);
    expect(selected.size).toBe(2);
    expect(toggleSelection(selected, ['line.wav'])).toEqual(new Set(['bell.wav']));
  });
});
