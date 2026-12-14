import { beforeEach, describe, expect, it } from 'vitest';
import {
  isHandSavedScene,
  rememberHandSavedScene,
  sceneFingerprint,
} from './scene-hand-edits';

beforeEach(() => {
  localStorage.clear();
});

describe('scene hand edits', () => {
  it('reports a scene as hand saved while the file still holds the saved text', () => {
    rememberHandSavedScene(
      '/tmp/proj',
      'start.txt',
      '陆川:……刚才也是这个时间。;\n',
    );
    expect(
      isHandSavedScene(
        '/tmp/proj',
        'start.txt',
        '陆川:……刚才也是这个时间。;\n',
      ),
    ).toBe(true);
  });

  it('stops reporting a hand save once production rewrites the file', () => {
    rememberHandSavedScene('/tmp/proj', 'start.txt', '陆川:我改过这一句。;\n');
    expect(
      isHandSavedScene('/tmp/proj', 'start.txt', '陆川:生产重写了这一句。;\n'),
    ).toBe(false);
  });

  it('keeps scenes and projects apart', () => {
    rememberHandSavedScene('/tmp/proj', 'start.txt', '同一段文字');
    expect(isHandSavedScene('/tmp/proj', 'chapter_01.txt', '同一段文字')).toBe(
      false,
    );
    expect(isHandSavedScene('/tmp/other', 'start.txt', '同一段文字')).toBe(
      false,
    );
  });

  it('treats a scene nobody saved by hand as untouched', () => {
    expect(isHandSavedScene('/tmp/proj', 'start.txt', '任何内容')).toBe(false);
  });

  it('fingerprints text by content, not by object identity', () => {
    expect(sceneFingerprint('甲')).toBe(sceneFingerprint('甲'));
    expect(sceneFingerprint('甲')).not.toBe(sceneFingerprint('乙'));
    expect(sceneFingerprint('甲乙')).not.toBe(sceneFingerprint('乙甲'));
  });
});
