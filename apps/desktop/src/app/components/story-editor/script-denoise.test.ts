import { describe, expect, it } from 'vitest';
import type { WebGalNode } from '../../lib/webgal-types';
import {
  buildDraftPreviewNodes,
  formatInlineCue,
  partitionOpeningSetup,
  replaceNodeById,
  summarizeOpeningSetup,
  validateSingleLineWebGalSource,
} from './script-denoise';

function makeNode(partial: Partial<WebGalNode> & { id: string; type: WebGalNode['type'] }): WebGalNode {
  return {
    content: '',
    flags: [],
    position: { x: 0, y: 0 },
    connections: [],
    ...partial,
  };
}

describe('partitionOpeningSetup', () => {
  it('folds leading intro and consecutive setVar commands before story body', () => {
    const items = [
      { index: 0, node: makeNode({ id: 'n1', type: 'intro', introLines: ['雨夜'] }) },
      { index: 1, node: makeNode({ id: 'n2', type: 'setVar', varName: 'affection', varValue: '0' }) },
      { index: 2, node: makeNode({ id: 'n3', type: 'setVar', varName: 'chapter', varValue: '1' }) },
      { index: 3, node: makeNode({ id: 'n4', type: 'changeBg', asset: 'station.png' }) },
      { index: 4, node: makeNode({ id: 'n5', type: 'dialogue', character: '林夏', content: '你好。' }) },
      { index: 5, node: makeNode({ id: 'n6', type: 'setVar', varName: 'met', varValue: 'true' }) },
    ];

    const { setupItems, bodyItems } = partitionOpeningSetup(items);
    expect(setupItems.map((item) => item.node.id)).toEqual(['n1', 'n2', 'n3']);
    expect(bodyItems.map((item) => item.node.id)).toEqual(['n4', 'n5', 'n6']);
    expect(summarizeOpeningSetup(setupItems)).toBe('开场黑屏 · 2 项变量');
  });

  it('returns empty setup when the scene starts directly with dialogue or background', () => {
    const items = [
      { index: 0, node: makeNode({ id: 'n1', type: 'changeBg', asset: 'room.png' }) },
      { index: 1, node: makeNode({ id: 'n2', type: 'setVar', varName: 'flag', varValue: '1' }) },
    ];

    const { setupItems, bodyItems } = partitionOpeningSetup(items);
    expect(setupItems).toHaveLength(0);
    expect(bodyItems).toHaveLength(2);
  });
});

describe('formatInlineCue', () => {
  it('formats background, audio, and flow commands with Galgame terminology', () => {
    expect(formatInlineCue(makeNode({ id: '1', type: 'changeBg', asset: 'classroom.png' }))).toEqual({
      label: '背景',
      detail: 'classroom.png',
      kind: 'bg',
    });
    expect(formatInlineCue(makeNode({ id: '2', type: 'bgm', asset: 'theme.mp3', volume: 60 }))).toEqual({
      label: '音乐',
      detail: 'theme.mp3 · 音量 60',
      kind: 'audio',
    });
    expect(formatInlineCue(makeNode({ id: '3', type: 'changeScene', targetScene: 'ep2.txt' }))).toEqual({
      label: '切换场次',
      detail: 'ep2.txt',
      kind: 'flow',
    });
  });
});

describe('replaceNodeById', () => {
  it('replaces one node in-place while preserving hidden comments and surrounding order', () => {
    const nodes: WebGalNode[] = [
      makeNode({ id: 'c1', type: 'comment', content: 'ollaic-asset-task: bg_1.png' }),
      makeNode({ id: 'd1', type: 'dialogue', character: '林夏', content: '旧台词' }),
      makeNode({ id: 'c2', type: 'comment', content: 'ollaic-figure-staging: changeFigure:a.png;' }),
    ];
    const parsed: WebGalNode[] = [
      makeNode({ id: 'tmp-1', type: 'dialogue', character: '林夏', content: '新台词' }),
    ];

    const result = replaceNodeById(nodes, 'd1', parsed);
    expect(result).not.toBeNull();
    expect(result!.nodes.map((n) => [n.id, n.type, n.content])).toEqual([
      ['c1', 'comment', 'ollaic-asset-task: bg_1.png'],
      ['d1', 'dialogue', '新台词'],
      ['c2', 'comment', 'ollaic-figure-staging: changeFigure:a.png;'],
    ]);
    expect(result!.primaryNode.id).toBe('d1');
  });

  it('returns null when parsed replacement is empty or target id does not exist', () => {
    const nodes = [makeNode({ id: 'd1', type: 'dialogue', content: 'hi' })];
    expect(replaceNodeById(nodes, 'd1', [])).toBeNull();
    expect(replaceNodeById(nodes, 'missing', nodes)).toBeNull();
  });

  it('allocates unique IDs when replacing node "1" with multiple nodes', () => {
    const nodes = [
      makeNode({ id: '1', type: 'dialogue', content: '第一句' }),
      makeNode({ id: '2', type: 'dialogue', content: '第二句' }),
    ];
    const replacement = [
      makeNode({ id: 'tmp-a', type: 'dialogue', content: '拆句 A' }),
      makeNode({ id: 'tmp-b', type: 'dialogue', content: '拆句 B' }),
    ];

    const result = replaceNodeById(nodes, '1', replacement);
    expect(result).not.toBeNull();
    const ids = result!.nodes.map((node) => node.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe('1');
  });
});

describe('validateSingleLineWebGalSource', () => {
  it('accepts valid single-line commands, escaped semicolons, and comment lines', () => {
    expect(validateSingleLineWebGalSource('林夏:你好。;')).toBeNull();
    expect(validateSingleLineWebGalSource('林夏:停顿\\;继续。;')).toBeNull();
    expect(validateSingleLineWebGalSource('; 注释;允许分号')).toBeNull();
    expect(validateSingleLineWebGalSource('changeBg:station.png -next;')).toBeNull();
  });

  it('rejects empty, multi-line, and trailing-after-semicolon inputs', () => {
    expect(validateSingleLineWebGalSource('   ')).toMatch(/不能为空/);
    expect(validateSingleLineWebGalSource('林夏:第一句;\n林夏:第二句;')).toMatch(/多行/);
    expect(validateSingleLineWebGalSource('林夏:你好;保留备注')).toMatch(/分号后/);
    expect(validateSingleLineWebGalSource('林夏:第一句;林夏:第二句;')).toMatch(/分号后/);
  });
});

describe('buildDraftPreviewNodes', () => {
  it('fast-forwards preceding state commands and preserves inherited speaker on continuation target', () => {
    const nodes: WebGalNode[] = [
      makeNode({ id: '1', type: 'setVar', varName: 'trust', varValue: '2' }),
      makeNode({ id: '2', type: 'changeBg', asset: 'station.png' }),
      makeNode({ id: '3', type: 'dialogue', character: '林夏', content: '第一句。' }),
      makeNode({ id: '4', type: 'changeFigure', asset: 'linxia_happy.png' }),
      makeNode({ id: '5', type: 'dialogue', content: '续接第二句。' }),
      makeNode({ id: '6', type: 'dialogue', character: '陆川', content: '后续台词。' }),
    ];

    const preview = buildDraftPreviewNodes(nodes, 4);
    expect(preview.map((n) => [n.id, n.type, n.next, n.character])).toEqual([
      ['1', 'setVar', true, undefined],
      ['2', 'changeBg', true, undefined],
      ['4', 'changeFigure', true, undefined],
      ['5', 'dialogue', false, '林夏'],
    ]);
  });
});
