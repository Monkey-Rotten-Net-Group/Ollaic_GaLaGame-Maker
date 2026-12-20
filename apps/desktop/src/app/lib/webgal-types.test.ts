import { describe, expect, it } from 'vitest';
import { isMachineComment, type WebGalNode } from './webgal-types';

function comment(content: string): WebGalNode {
  return {
    id: '1',
    type: 'comment',
    content,
    flags: [],
    position: { x: 0, y: 0 },
    connections: [],
  };
}

describe('isMachineComment', () => {
  it.each([
    'Ollaic Agent scene: 听见回声',
    'Planned assets in this production: 5',
    'Planned assets: bg_01.png',
    'Ollaic Scene Staging',
    'ollaic-asset-task:figure_protagonist_default',
    'ollaic-background-staging:changeBg:bg_opening.png -next;',
    'ollaic-figure-staging:changeFigure:none -id=heroine -right;',
    'ollaic-bgm-staging:bgm:rain.mp3;',
    'COMMENT: internal sync marker',
  ])('folds the production marker %s', (content) => {
    expect(isMachineComment(comment(content))).toBe(true);
  });

  it('keeps an author comment readable', () => {
    expect(isMachineComment(comment('小节：雨夜车站'))).toBe(false);
    expect(isMachineComment(comment('TODO 补一句旁白'))).toBe(false);
  });

  it('never folds a line that carries story text', () => {
    expect(
      isMachineComment({
        id: '2',
        type: 'dialogue',
        character: '陆川',
        content: 'Ollaic Agent scene: 这句是台词',
        flags: [],
        position: { x: 0, y: 0 },
        connections: [],
      }),
    ).toBe(false);
  });
});
