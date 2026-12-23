import { expect, it } from 'vitest';
import { buildVoiceCards, indexAudioScene } from './audio-scenes';
import { emptyAssetMetadata } from './asset-metadata';

const line = {
  id: '1',
  type: 'dialogue' as const,
  character: 'Alice',
  content: 'Hello',
  flags: [],
  position: { x: 0, y: 0 },
  connections: [],
};
it('scopes identical lines to the scene and occurrence while preserving explicit reuse', () => {
  const scenes = [
    indexAudioScene('a.txt', [{ ...line, voice: 'a.wav' }, line]),
    indexAudioScene('b.txt', [
      { ...line, voice: 'b.wav' },
      { ...line, voice: 'a.wav' },
    ]),
  ];
  const files = new Set(['a.wav', 'b.wav']);
  const metadata = emptyAssetMetadata();
  const { cards, additions } = buildVoiceCards(scenes, metadata, files);
  expect(new Set(cards.map((c) => c.id)).size).toBe(4);
  expect(cards.map((c) => c.voiceAsset)).toEqual(['a.wav', null, 'b.wav', 'a.wav']);
  expect(cards.map((c) => c.usages?.map((u) => u.sceneFile))).toEqual([
    ['a.txt'],
    ['a.txt'],
    ['b.txt'],
    ['b.txt'],
  ]);
  metadata.voiceCards = additions;
  metadata.voiceCards[cards[0].id].emotion = 'happy';
  const again = buildVoiceCards(scenes, metadata, files);
  expect(again.additions).toEqual({});
  expect(again.cards[0].emotion).toBe('happy');
  expect(again.cards[2].emotion).not.toBe('happy');
});
it('retains script line numbers without caching unrelated nodes', () => {
  const scene = indexAudioScene('a.txt', [{ ...line, type: 'changeBg' }, line]);
  expect(scene.nodes).toHaveLength(1);
  expect(scene.nodes[0].lineNumber).toBe(2);
  expect(scene.nodes[0]).not.toHaveProperty('connections');
});

it('migrates a unique legacy binding without assigning it to ambiguous repeated lines', () => {
  const metadata = emptyAssetMetadata();
  // The pre-migration key for Alice, Hello and the default emotion.
  metadata.voiceCards.gd6449 = {
    id: 'gd6449',
    character: 'Alice',
    text: 'Hello',
    emotion: '默认',
    targetStem: 'custom',
    voiceAsset: 'custom.wav',
    prompt: 'soft',
  };
  const files = new Set(['custom.wav']);
  const scene = indexAudioScene('first.txt', [line]);
  expect(buildVoiceCards([scene], metadata, files).cards[0]).toMatchObject({
    targetStem: 'custom',
    voiceAsset: 'custom.wav',
    prompt: 'soft',
  });
  const other = indexAudioScene('second.txt', [line]);
  const { cards } = buildVoiceCards([scene, other], metadata, files);
  expect(cards.map((card) => card.voiceAsset)).toEqual([null, null]);
  expect(metadata.voiceCards.gd6449.voiceAsset).toBe('custom.wav');
});
