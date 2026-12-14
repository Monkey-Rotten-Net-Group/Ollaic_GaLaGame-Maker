import type { AssetInfo } from './assets-ipc';
import type { AiChatMessage } from './ai-ipc';
import type { SessionDigest } from '../hooks/useChatSession';
import type { WebGalNode } from './webgal-types';
import { estimateContextTokens } from './agent-context-budget';

export type AiEditScope = 'node' | 'scene' | 'full';

export interface AiEditScopeContext {
  scope: AiEditScope;
  selectedNode?: WebGalNode | null;
  selectedNodeIndex?: number;
}

export interface MissingAssetIssue {
  command: string;
  file: string;
  expectedCategory: string;
}

export interface DiffLine {
  kind: 'context' | 'added' | 'removed';
  text: string;
}

const categoryLabels: Record<string, string> = {
  background: '背景',
  figure: '立绘',
  bgm: 'BGM',
  vocal: '语音 / 音效',
  video: '视频',
};

function uniqueByName(assets: AssetInfo[]): AssetInfo[] {
  const seen = new Set<string>();
  const result: AssetInfo[] = [];
  for (const asset of assets) {
    const key = `${asset.category}/${asset.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(asset);
  }
  return result;
}

const DEFAULT_SCRIPT_CONTEXT_LINES = 120;

export function buildNumberedScriptContext(script: string, maxLines = DEFAULT_SCRIPT_CONTEXT_LINES): string {
  const lines = script.split('\n');
  const truncated = lines.length > maxLines;
  const visible = truncated
    ? [...lines.slice(0, 40), '; ...中间内容已省略...', ...lines.slice(-80)]
    : lines;
  const omitted = truncated ? lines.length - visible.length + 1 : 0;
  return visible.map((line, index) => {
    if (truncated && index === 40) return line;
    const lineNo = truncated && index > 40 ? index + omitted : index + 1;
    return `${lineNo}: ${line}`;
  }).join('\n');
}

export function buildFocusedSceneExcerpt({
  script, selectedNodeIndex, nodeCount, tokenBudget,
}: {
  script: string;
  selectedNodeIndex: number;
  nodeCount: number;
  tokenBudget: number;
}): string | undefined {
  const lines = script.replace(/\r\n/g, '\n').split('\n');
  if (lines.length <= DEFAULT_SCRIPT_CONTEXT_LINES && estimateContextTokens(script) <= tokenBudget) {
    return undefined;
  }

  // The WebGAL parser yields one node per non-blank source line. Node order
  // counts comments but skips blank lines, so it is not the patch line number.
  let focus: number | undefined;
  let sourceNodeCount = 0;
  for (const [index, line] of lines.entries()) {
    if (!/\P{White_Space}/u.test(line)) continue;
    if (sourceNodeCount === selectedNodeIndex) focus = index;
    sourceNodeCount += 1;
  }
  if (sourceNodeCount !== nodeCount || focus === undefined) return undefined;

  const numbered = (index: number) => `${index + 1}: ${lines[index]}`;
  const lineCost = (index: number) => index < 0 || index >= lines.length
    ? Infinity
    : estimateContextTokens(`${numbered(index)}\n`);
  let first = focus;
  let last = focus;
  let remaining = tokenBudget - estimateContextTokens(numbered(focus));
  let before = lineCost(first - 1);
  let after = lineCost(last + 1);
  while (last - first + 1 < DEFAULT_SCRIPT_CONTEXT_LINES) {
    if (before > remaining && after > remaining) break;
    if (before <= remaining && (focus - first <= last - focus || after > remaining)) {
      first -= 1;
      remaining -= before;
      before = lineCost(first - 1);
    } else {
      last += 1;
      remaining -= after;
      after = lineCost(last + 1);
    }
  }
  const body = lines.slice(first, last + 1).map((_, offset) => numbered(first + offset));
  return [`节选第 ${first + 1}–${last + 1} 行，共 ${lines.length} 行。选中第 ${focus + 1} 行。`, ...body].join('\n');
}

export function buildAssetContext(assets: AssetInfo[], limitPerCategory = 24): string {
  if (assets.length === 0) {
    return '当前素材库未读取到可用素材。生成脚本时不要编造素材名；如果需要素材，请明确提示缺少素材。';
  }

  const grouped = new Map<string, AssetInfo[]>();
  for (const asset of uniqueByName(assets)) {
    const list = grouped.get(asset.category) ?? [];
    list.push(asset);
    grouped.set(asset.category, list);
  }

  const sections: string[] = [];
  for (const [category, list] of grouped) {
    const names = list.slice(0, limitPerCategory).map((asset) => asset.name);
    const omitted = list.length > limitPerCategory ? `，另有 ${list.length - limitPerCategory} 个未列出` : '';
    sections.push(`- ${categoryLabels[category] ?? category}: ${names.join(', ')}${omitted}`);
  }

  return [
    '当前素材库可用文件如下。生成 WebGAL 内容时必须优先使用这些文件名；不要引用列表外素材。',
    ...sections,
  ].join('\n');
}

export function hasAssetContextTruncation(assets: AssetInfo[], limitPerCategory = 24): boolean {
  const grouped = new Map<string, number>();
  for (const asset of uniqueByName(assets)) {
    grouped.set(asset.category, (grouped.get(asset.category) ?? 0) + 1);
  }
  return Array.from(grouped.values()).some((count) => count > limitPerCategory);
}

export function createLineDiff(beforeContent: string, afterContent: string): DiffLine[] {
  const beforeLines = beforeContent.split('\n');
  const afterLines = afterContent.split('\n');
  const table: number[][] = Array.from({ length: beforeLines.length + 1 }, () => Array(afterLines.length + 1).fill(0));

  for (let i = beforeLines.length - 1; i >= 0; i -= 1) {
    for (let j = afterLines.length - 1; j >= 0; j -= 1) {
      table[i][j] = beforeLines[i] === afterLines[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const full: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < beforeLines.length && j < afterLines.length) {
    if (beforeLines[i] === afterLines[j]) {
      full.push({ kind: 'context', text: beforeLines[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      full.push({ kind: 'removed', text: beforeLines[i] });
      i += 1;
    } else {
      full.push({ kind: 'added', text: afterLines[j] });
      j += 1;
    }
  }
  while (i < beforeLines.length) {
    full.push({ kind: 'removed', text: beforeLines[i] });
    i += 1;
  }
  while (j < afterLines.length) {
    full.push({ kind: 'added', text: afterLines[j] });
    j += 1;
  }

  if (!full.some((line) => line.kind !== 'context')) return [{ kind: 'context', text: '无文本差异' }];

  const keep = new Set<number>();
  full.forEach((line, index) => {
    if (line.kind === 'context') return;
    for (let k = Math.max(0, index - 2); k <= Math.min(full.length - 1, index + 2); k += 1) {
      keep.add(k);
    }
  });

  const compact: DiffLine[] = [];
  let skipped = false;
  full.forEach((line, index) => {
    if (!keep.has(index)) {
      skipped = true;
      return;
    }
    if (skipped && compact.length > 0) {
      compact.push({ kind: 'context', text: '...' });
    }
    skipped = false;
    compact.push(line);
  });
  return compact;
}

/**
 * Replays the complete persisted conversation without imposing a message
 * count limit. Tool activity is flattened into bounded assistant context so
 * a later request can remember what was searched or staged. The token budget
 * layer decides when this needs compaction.
 */
export function buildConversationMessages(
  history: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    sceneName?: string;
    steps?: Array<{
      text?: string;
      toolCalls?: Array<{
        name: string;
        ok?: boolean;
        error?: string;
        arguments?: Record<string, unknown>;
        resultSummary?: string;
      }>;
    }>;
  }>,
  digest: SessionDigest | null = null,
): AiChatMessage[] {
  const replay = history
    .filter((message) => message.id !== '1')
    .map((message) => {
      if (message.role !== 'assistant' || !message.steps?.length) {
        return {
          role: message.role,
          content: formatConversationMessage(message.content, message.sceneName),
        } satisfies AiChatMessage;
      }
      const toolContext = message.steps.flatMap((step) => (step.toolCalls ?? []).map((call) => {
        const args = call.arguments ? ` args=${JSON.stringify(call.arguments)}` : '';
        const result = call.resultSummary ? ` result=${call.resultSummary}` : '';
        const status = call.ok === false ? ` error=${call.error ?? 'failed'}` : ' ok';
        return `- ${call.name}${status}${args}${result}`;
      }));
      const stepText = message.steps.map((step) => step.text?.trim()).filter(Boolean);
      const text = formatConversationMessage(summarizeAssistantHistory(message.content), message.sceneName);
      return {
        role: 'assistant',
        content: [
          text,
          stepText.length > 0 ? `处理记录:\n${stepText.join('\n')}` : '',
          toolContext.length > 0 ? `工具上下文:\n${toolContext.join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      } satisfies AiChatMessage;
    });
  if (!digest) return replay;
  const digestText = [
    '【会话摘要】这是较早对话的结构化工作状态，不是当前场景正文。',
    digest.goal ? `当前目标：${digest.goal}` : '',
    digest.decisions.length > 0 ? `已确认/已讨论：\n${digest.decisions.map((item) => `- ${item}`).join('\n')}` : '',
    digest.completed.length > 0 ? `已完成操作：\n${digest.completed.map((item) => `- ${item}`).join('\n')}` : '',
    digest.openQuestions.length > 0 ? `待确认事项：\n${digest.openQuestions.map((item) => `- ${item}`).join('\n')}` : '',
    digest.nextStep ? `最近目标：${digest.nextStep}` : '',
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: digestText }, ...replay];
}

function formatConversationMessage(content: string, sceneName?: string): string {
  return sceneName ? `[对话关联场景: ${sceneName}]\n${content}` : content;
}

function summarizeAssistantHistory(content: string): string {
  const trimmed = content.trim();
  return trimmed.length > 500 ? `${trimmed.slice(0, 500)}...` : trimmed;
}

export function resolveEffectiveEditScope(
  scope: AiEditScope | undefined,
  selectedNode: WebGalNode | null | undefined,
  fallbackScope?: AiEditScope,
): AiEditScope | undefined {
  const effective = scope ?? fallbackScope;
  if (!effective) return undefined;
  if (effective === 'node' && !selectedNode) {
    return fallbackScope && fallbackScope !== 'node' ? fallbackScope : 'scene';
  }
  return effective;
}

function summarizeNodeForScope(node: WebGalNode): string {
  const summary: Record<string, unknown> = {
    id: node.id,
    type: node.type,
  };
  if (node.character) summary.character = node.character;
  if (node.content) summary.content = node.content;
  if (node.asset) summary.asset = node.asset;
  if (node.figurePosition) summary.figurePosition = node.figurePosition;
  if (node.figureCharacter) summary.figureCharacter = node.figureCharacter;
  if (node.figureEmotion) summary.figureEmotion = node.figureEmotion;
  if (node.choices?.length) summary.choices = node.choices;
  if (node.targetScene) summary.targetScene = node.targetScene;
  if (node.labelName) summary.labelName = node.labelName;
  if (node.varName) summary.varName = node.varName;
  if (node.varValue !== undefined) summary.varValue = node.varValue;
  if (node.introLines?.length) summary.introLines = node.introLines;
  return JSON.stringify(summary);
}

export function buildEditScopeContext(
  scopeContext: AiEditScopeContext | undefined,
  currentSceneName: string,
): string {
  if (!scopeContext) return '';
  if (scopeContext.scope === 'node' && scopeContext.selectedNode) {
    const indexLabel =
      scopeContext.selectedNodeIndex !== undefined && scopeContext.selectedNodeIndex >= 0
        ? `第 ${scopeContext.selectedNodeIndex + 1} 条指令`
        : '当前选中指令';
    return `当前编辑范围：行级聚焦（场景 ${currentSceneName}，${indexLabel}，节点 ${summarizeNodeForScope(scopeContext.selectedNode)}）。请优先围绕该选中行及相邻上下文修改或讨论；调用编辑工具时，请以上方「当前场景脚本」中的实际 txt 行号为准。`;
  }
  if (scopeContext.scope === 'full') {
    return '当前编辑范围：全剧范围（项目全部场景）。你可以通过 list_scenes / read_scene 读取项目中的其他场景，并按需跨场景、角色或素材提出修改。';
  }
  return `当前编辑范围：仅当前场景（${currentSceneName}）。请仅针对当前场景 ${currentSceneName} 提出剧本修改，不要跨场景修改其他场景文件；如需上下文可按需使用只读工具查阅。`;
}

export function formatUserTurnContent(
  historyMessages: Array<{ id: string; sceneName?: string }>,
  currentSceneName: string,
  text: string,
  scopeContext?: AiEditScopeContext,
): string {
  const hasCrossSceneHistory = historyMessages.some(
    (m) => m.id !== '1' && m.sceneName && m.sceneName !== currentSceneName,
  );
  if (!scopeContext) {
    return hasCrossSceneHistory
      ? `[当前打开场景: ${currentSceneName} — 请针对本场景直接操作，勿沿用历史消息中的旧场景]\n${text}`
      : text;
  }
  const scopeTag =
    scopeContext.scope === 'node' && scopeContext.selectedNode
      ? `行级聚焦（${
          scopeContext.selectedNodeIndex !== undefined && scopeContext.selectedNodeIndex >= 0
            ? `第 ${scopeContext.selectedNodeIndex + 1} 条指令`
            : `节点 ${scopeContext.selectedNode.id}`
        }）`
      : scopeContext.scope === 'full'
        ? '全剧范围（可跨场景读取与修改）'
        : `仅编辑当前场景 ${currentSceneName}`;
  const sceneRule =
    hasCrossSceneHistory && scopeContext.scope !== 'full'
      ? ' — 请针对本场景直接操作，勿沿用历史消息中的旧场景'
      : '';
  return `[当前打开场景: ${currentSceneName}${sceneRule} | 编辑范围: ${scopeTag}]\n${text}`;
}
