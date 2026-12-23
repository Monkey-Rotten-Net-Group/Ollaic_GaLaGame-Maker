import type { WebGalNode } from './webgal-types';
import type { AssetMetadata, VoiceAssetCard } from './assets-ipc';

export interface AudioScene {
  sceneName: string;
  nodes: (Pick<WebGalNode, 'type' | 'content' | 'voice' | 'character' | 'asset'> & {
    lineNumber: number;
  })[];
}

export function indexAudioScene(sceneName: string, nodes: WebGalNode[]): AudioScene {
  return {
    sceneName,
    nodes: nodes.flatMap(({ type, content, voice, character, asset }, index) =>
      type === 'dialogue' || type === 'narrator' || type === 'bgm' || type === 'playEffect'
        ? [{ type, content, voice, character, asset, lineNumber: index + 1 }]
        : [],
    ),
  };
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function safeStem(value: string): string {
  return (
    value
      .trim()
      .replace(/\s+/g, '_')
      .replace(/[\\/:*?"<>|#%&{}$!'@+`=]/g, '')
      .slice(0, 32) || 'voice'
  );
}

function voiceCardId(character: string, text: string, emotion: string): string {
  return hashText(`${character}\n${text}\n${emotion || '默认'}`);
}

function voiceTargetStem(character: string, sceneStem: string, lineNumber: number): string {
  return `v_${safeStem(character || 'narrator')}_${safeStem(sceneStem)}_${lineNumber}`;
}

// Old naming scheme (`v_角色_<台词哈希>`); kept only to detect never-customized
// stems so we can migrate them to the readable scene+line form.
function legacyVoiceTargetStem(character: string, text: string): string {
  return `v_${safeStem(character || 'narrator')}_${hashText(text).slice(0, 8)}`;
}

export function buildVoiceCards(
  scenes: AudioScene[],
  metadata: Pick<AssetMetadata, 'voiceCards' | 'deletedVoiceCards'>,
  files: Set<string>,
) {
  const cards: VoiceAssetCard[] = [];
  const additions: Record<string, VoiceAssetCard> = {};
  const stored = metadata.voiceCards;
  const deleted = new Set(metadata.deletedVoiceCards);
  const counts = new Map<string, number>();
  const lines = scenes.flatMap(({ sceneName, nodes }) => {
    const occurrences = new Map<string, number>();
    return nodes.flatMap((node) => {
      if ((node.type !== 'dialogue' && node.type !== 'narrator') || !node.content.trim()) return [];
      const character = node.character?.trim() || '';
      const text = node.content.trim();
      const key = JSON.stringify([character, text]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const occurrence = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, occurrence);
      const id = `line-${encodeURIComponent(sceneName)}-${hashText(key)}-${occurrence}`;
      return [{ sceneName, node, character, text, key, id }];
    });
  });
  for (const { sceneName, node, character, text, key, id } of lines) {
    const legacyId = hashText(`${character}\n${text}`);
    const oldId = voiceCardId(character, text, stored[legacyId]?.emotion || '默认');
    if (deleted.has(id) || deleted.has(oldId) || deleted.has(legacyId)) continue;
    const legacy = stored[oldId] ?? stored[legacyId];
    const freshStem = voiceTargetStem(character, sceneName.replace(/\.txt$/i, ''), node.lineNumber);
    // A shared legacy card cannot identify which repeated line owns its audio.
    const previous =
      stored[id] ??
      (counts.get(key) === 1 || legacy?.targetStem === freshStem ? legacy : undefined);
    const targetStem =
      previous?.targetStem && previous.targetStem !== legacyVoiceTargetStem(character, text)
        ? previous.targetStem
        : freshStem;
    const linked = node.voice || previous?.voiceAsset || null;
    const card: VoiceAssetCard = {
      id,
      character,
      text,
      emotion: previous?.emotion || '默认',
      prompt: previous?.prompt || '',
      targetStem,
      voiceAsset: linked,
    };
    if (!stored[id]) additions[id] = card;
    cards.push({
      ...card,
      voiceAsset: linked && files.has(linked) ? linked : null,
      usages: [
        {
          sceneFile: sceneName,
          lineNumber: node.lineNumber,
          lineContent: `${character}:${text};`,
          command: 'voice',
        },
      ],
    });
  }
  return { cards, additions };
}
