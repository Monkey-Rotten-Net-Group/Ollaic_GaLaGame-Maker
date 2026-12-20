import type { Character } from '../../lib/character-types';
import { figureLabel } from '../../lib/node-display';
import type { WebGalCommandType, WebGalNode } from '../../lib/webgal-types';
import { getCommandSummary } from './command-presentation';

export interface IndexedSceneNode {
  node: WebGalNode;
  index: number;
}

const OPENING_SETUP_TYPES: ReadonlySet<WebGalCommandType> = new Set([
  'intro',
  'setVar',
  'setTextbox',
]);

/** Returns true for commands that belong to a scene's opening initialization block. */
export function isOpeningSetupNode(node: WebGalNode): boolean {
  return OPENING_SETUP_TYPES.has(node.type);
}

/**
 * Splits leading contiguous initialization commands (such as `intro` and
 * consecutive `setVar` lines) at the top of a scene from the story body.
 */
export function partitionOpeningSetup(items: IndexedSceneNode[]): {
  setupItems: IndexedSceneNode[];
  bodyItems: IndexedSceneNode[];
} {
  let splitAt = 0;
  while (splitAt < items.length && isOpeningSetupNode(items[splitAt].node)) {
    splitAt += 1;
  }
  return {
    setupItems: items.slice(0, splitAt),
    bodyItems: items.slice(splitAt),
  };
}

export function summarizeOpeningSetup(setupItems: IndexedSceneNode[]): string {
  const hasIntro = setupItems.some(({ node }) => node.type === 'intro');
  const varCount = setupItems.filter(({ node }) => node.type === 'setVar').length;
  const parts: string[] = [];
  if (hasIntro) parts.push('开场黑屏');
  if (varCount > 0) parts.push(`${varCount} 项变量`);
  if (parts.length === 0) return `${setupItems.length} 条初始化指令`;
  return parts.join(' · ');
}

export type InlineCueKind = 'bg' | 'figure' | 'audio' | 'flow' | 'meta';

export interface InlineCuePresentation {
  label: string;
  detail: string;
  kind: InlineCueKind;
}

/**
 * Formats a non-dialogue / non-branch WebGAL command into a concise Chinese
 * inter-line cue for the continuous script stream.
 */
export function formatInlineCue(
  node: WebGalNode,
  characters?: Character[],
): InlineCuePresentation {
  switch (node.type) {
    case 'changeBg': {
      const asset = (node.asset || node.content || '').trim();
      return {
        label: '背景',
        detail: !asset ? '未选择背景' : asset === 'none' ? '清除背景' : asset,
        kind: 'bg',
      };
    }
    case 'changeFigure':
      return {
        label: '立绘',
        detail: figureLabel(node, characters),
        kind: 'figure',
      };
    case 'miniAvatar': {
      const asset = (node.asset || node.content || '').trim();
      return {
        label: '小头像',
        detail: !asset ? '未选择小头像' : asset === 'none' ? '隐藏小头像' : asset,
        kind: 'figure',
      };
    }
    case 'bgm': {
      const asset = (node.asset || node.content || '').trim();
      const volumeText = node.volume !== undefined ? ` · 音量 ${node.volume}` : '';
      return {
        label: '音乐',
        detail: !asset ? '未选择音乐' : asset === 'none' ? '停止音乐' : `${asset}${volumeText}`,
        kind: 'audio',
      };
    }
    case 'playEffect': {
      const asset = (node.asset || node.content || '').trim();
      const volumeText = node.volume !== undefined ? ` · 音量 ${node.volume}` : '';
      return {
        label: '音效',
        detail: asset ? `${asset}${volumeText}` : '未选择音效',
        kind: 'audio',
      };
    }
    case 'playVideo':
      return {
        label: '视频',
        detail: (node.asset || node.content || '').trim() || '未选择视频',
        kind: 'audio',
      };
    case 'changeScene':
      return {
        label: '切换场次',
        detail: node.targetScene || node.content || '未选择场次',
        kind: 'flow',
      };
    case 'callScene':
      return {
        label: '调用场次',
        detail: node.targetScene || node.content || '未选择场次',
        kind: 'flow',
      };
    case 'label':
      return {
        label: '标签',
        detail: node.labelName || node.content || '未命名标签',
        kind: 'flow',
      };
    case 'jumpLabel':
      return {
        label: '跳转标签',
        detail: node.labelName || node.content || '未指定标签',
        kind: 'flow',
      };
    case 'end':
      return {
        label: '场次结束',
        detail: '返回标题画面',
        kind: 'flow',
      };
    case 'intro':
      return {
        label: '开场黑屏',
        detail: node.introLines?.filter(Boolean).join(' / ') || node.content || '空黑屏文字',
        kind: 'meta',
      };
    case 'setVar':
      return {
        label: '变量',
        detail: node.varName ? `${node.varName} = ${node.varValue ?? ''}` : node.content || '未设置变量',
        kind: 'meta',
      };
    case 'setTextbox':
      return {
        label: '对话框',
        detail: node.content === 'hide' ? '隐藏对话框' : node.content || '显示对话框',
        kind: 'meta',
      };
    case 'getUserInput':
      return {
        label: '玩家输入',
        detail: node.inputTitle || node.varName || node.content || '输入变量',
        kind: 'flow',
      };
    case 'setAnimation':
      return {
        label: '动效',
        detail: getCommandSummary(node),
        kind: 'meta',
      };
    case 'setTransform':
      return {
        label: '变换',
        detail: node.content || '立绘变换',
        kind: 'meta',
      };
    case 'unlockCg':
      return {
        label: '解锁 CG',
        detail: node.displayName || node.asset || node.content || '未指定 CG',
        kind: 'meta',
      };
    case 'unlockBgm':
      return {
        label: '解锁音乐',
        detail: node.displayName || node.asset || node.content || '未指定音乐',
        kind: 'meta',
      };
    case 'comment':
      return {
        label: '备注',
        detail: node.content || '空备注',
        kind: 'meta',
      };
    default:
      return {
        label: '指令',
        detail: getCommandSummary(node),
        kind: 'meta',
      };
  }
}

const PREVIEW_STATE_COMMAND_TYPES: ReadonlySet<WebGalCommandType> = new Set([
  'setVar',
  'changeBg',
  'changeFigure',
  'miniAvatar',
  'bgm',
  'setTextbox',
  'setAnimation',
  'setTransform',
]);

/**
 * Validates single-line WebGAL source input before parsing so multi-line pastes
 * or trailing content after an unescaped semicolon are never silently truncated.
 */
export function validateSingleLineWebGalSource(source: string): string | null {
  const trimmed = source.trim();
  if (!trimmed) {
    return 'WebGAL 源码不能为空';
  }
  if (/[\r\n]/.test(trimmed)) {
    return '单行源码仅支持单条 WebGAL 指令，请勿粘贴多行内容；如需编辑多行请打开整场脚本源码。';
  }
  if (trimmed.startsWith(';')) {
    return null;
  }

  let escaped = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === ';') {
      const trailing = trimmed.slice(i + 1).trim();
      if (trailing.length > 0) {
        return '单行源码不支持在分号后保留额外指令或行尾注释（保存时会丢失），请拆分到独立行后再应用。';
      }
      break;
    }
  }
  return null;
}

/**
 * Builds an in-memory WebGAL node sequence that fast-forwards all preceding
 * visual/audio/variable state commands (`-next`) up to `targetIndex` so the
 * runtime preview matches an unsaved draft at that exact line.
 */
export function buildDraftPreviewNodes(
  nodes: WebGalNode[],
  targetIndex: number,
): WebGalNode[] {
  if (targetIndex < 0 || targetIndex >= nodes.length) {
    return nodes;
  }

  const previewNodes: WebGalNode[] = [];
  let activeSpeaker = '';

  for (let i = 0; i < targetIndex; i += 1) {
    const node = nodes[i];
    if (node.type === 'dialogue') {
      const speaker = node.character?.trim();
      if (speaker) activeSpeaker = speaker;
      continue;
    }
    if (!PREVIEW_STATE_COMMAND_TYPES.has(node.type)) {
      continue;
    }
    const hasNextFlag = node.flags.some((flag) => flag.key === 'next');
    previewNodes.push({
      ...node,
      next: true,
      flags: hasNextFlag ? node.flags : [...node.flags, { key: 'next', value: true }],
    });
  }

  const target = nodes[targetIndex];
  const resolvedTarget: WebGalNode =
    target.type === 'dialogue' && !target.character?.trim() && activeSpeaker
      ? {
          ...target,
          character: activeSpeaker,
          next: false,
          flags: target.flags.filter((flag) => flag.key !== 'next'),
        }
      : {
          ...target,
          next: false,
          flags: target.flags.filter((flag) => flag.key !== 'next'),
        };

  previewNodes.push(resolvedTarget);
  return previewNodes;
}

/**
 * Replaces one node in-place by ID using parsed WebGAL replacement nodes.
 * Preserves the exact order of all surrounding nodes (including hidden metadata
 * and machine comments) and keeps the original node ID when replacing 1-for-1.
 */
export function replaceNodeById(
  nodes: WebGalNode[],
  targetNodeId: string,
  parsedReplacement: WebGalNode[],
): { nodes: WebGalNode[]; primaryNode: WebGalNode } | null {
  if (parsedReplacement.length === 0) return null;
  const targetIndex = nodes.findIndex((node) => node.id === targetNodeId);
  if (targetIndex < 0) return null;

  // Keep targetNodeId in usedIds because offset 0 reuses it.
  const usedIds = new Set(nodes.map((node) => node.id));

  let nextSeq = 1;
  const allocateId = (): string => {
    while (usedIds.has(String(nextSeq))) nextSeq += 1;
    const id = String(nextSeq++);
    usedIds.add(id);
    return id;
  };

  const replacement = parsedReplacement.map((node, offset) => ({
    ...node,
    id: offset === 0 ? targetNodeId : allocateId(),
  }));

  const nextNodes = [
    ...nodes.slice(0, targetIndex),
    ...replacement,
    ...nodes.slice(targetIndex + 1),
  ];
  return { nodes: nextNodes, primaryNode: replacement[0] };
}
