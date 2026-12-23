import type { AssetInfo, VoiceAssetCard } from './assets-ipc';
import type { WebGalNode } from './webgal-types';

export function toggleSelection(previous: Set<string>, ids: string[]) {
  const next = new Set(previous);
  const remove = ids.every((id) => previous.has(id));
  for (const id of ids) {
    if (remove) next.delete(id);
    else next.add(id);
  }
  return next;
}

export function groupVocalAssets(
  files: AssetInfo[],
  scenes: {
    sceneName: string;
    nodes: Pick<WebGalNode, 'type' | 'content' | 'asset' | 'voice' | 'character'>[];
  }[],
  cards: VoiceAssetCard[],
  mode: 'scene' | 'character',
) {
  const labels = new Map<string, Set<string>>();
  function add(file: string, label: string) {
    const names = labels.get(file) ?? new Set<string>();
    names.add(label);
    labels.set(file, names);
  }
  for (const { sceneName, nodes } of scenes) {
    for (const node of nodes) {
      if (node.voice)
        add(node.voice, mode === 'scene' ? sceneName : node.character?.trim() || '旁白');
      if (node.type === 'playEffect') {
        const name = (node.asset || node.content).trim();
        if (name && name !== 'none') add(name, mode === 'scene' ? sceneName : '音效');
      }
    }
  }
  for (const card of cards) {
    if (!card.voiceAsset) continue;
    if (mode === 'character') add(card.voiceAsset, card.character.trim() || '旁白');
    else for (const usage of card.usages ?? []) add(card.voiceAsset, usage.sceneFile);
  }
  const groups = new Map<string, AssetInfo[]>();
  for (const file of files) {
    const fallback = mode === 'scene' ? '未关联场景' : '未关联角色';
    for (const label of labels.get(file.name) ?? [fallback]) {
      const group = groups.get(label) ?? [];
      group.push(file);
      groups.set(label, group);
    }
  }
  return Array.from(groups).sort(([a], [b]) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}
