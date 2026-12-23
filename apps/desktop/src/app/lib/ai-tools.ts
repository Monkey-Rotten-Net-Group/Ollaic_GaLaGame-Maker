/**
 * AI agent tool registry.
 *
 * Tools execute reads and memory maintenance directly; story writes are staged.
 * Each tool is either:
 *  - 'read'  — executed automatically inside the agent loop; its result is fed
 *              back to the model. Read tools wrap existing IPC and self-truncate
 *              to avoid blowing up the context window.
 *  - 'write' — NOT executed here. The loop "stages" the call into a change set
 *              and the user approves the whole set at the end. The run() of a
 *              write tool just normalizes/echoes its arguments.
 *  - 'memory' — persists individual memory entries immediately.
 *
 * The model sees tool schemas via ToolDef; the loop dispatches by name.
 */

import type { ToolDef } from './ai-ipc';
import { listAiUploads, readAiUpload, searchAiUpload } from './ai-uploads-ipc';
import { assetMetadataEntry, loadAssetMetadata } from './asset-metadata';
import { listAllAssets, listAssets, type AssetInfo, type AssetMetadata } from './assets-ipc';
import { getCharacter, listCharacterNames, listCharacters } from './character-ipc';
import { addMemoryEntry, deleteMemoryEntry, MEMORY_CATEGORIES, memoryEntries, readProjectMemory, updateMemoryEntry, type MemoryCategory } from './project-memory';
import { getScenePath, listScenes, parseScene, parseSceneHeader, readFileText } from './webgal-ipc';
import { isEditorPatch, type EditorPatch } from './editor-patch';
import { figureFileTail, findCharacter, resolveSpriteFile } from './figure-resolve';
import type { Character } from './character-types';
import {
  extractSceneLinks,
  type ChoiceBranch,
  type WebGalCommandType,
  type WebGalFlag,
  type WebGalNode,
} from './webgal-types';

export type ToolKind = 'read' | 'write' | 'memory';

export interface AgentTool {
  name: string;
  description: string;
  kind: ToolKind;
  /** JSON Schema for the tool parameters. */
  schema: unknown;
  /** Execute reads/memory operations or normalize story writes. */
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

export interface ToolContext {
  projectPath: string | null;
  currentSceneName: string;
  currentSceneContext?: { source: string; fullyIncluded: boolean };
  /**
   * Reference files attached to the message being answered. Attaching is the
   * access gate, not just a ranking hint: files the user did not attach are
   * invisible to this turn, so an unrelated leftover upload can never leak into
   * an answer. Undefined means "no attachment context" and is treated as empty.
   */
  attachedUploadIds?: string[];
  /**
   * In-flight scene contents staged earlier in the current multi-turn agent run.
   * Ensures read_scene and list_scenes observe read-your-writes for newly created
   * or edited scenes before user confirmation writes them to disk.
   */
  stagedSceneContents?: ReadonlyMap<string, string>;
}

const SCENE_READ_MAX_LINES = 200;
const ASSET_LIST_LIMIT = 200;
const REFERENCE_READ_MAX_LINES = 200;

function sceneDir(projectPath: string): string {
  return `${projectPath}/game/scene`;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

function asBool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const out = value
      .map((item) => asString(item))
      .filter((item): item is string => Boolean(item));
    return out.length > 0 ? out : undefined;
  }
  const single = asString(value);
  if (!single) return undefined;
  const out = single
    .split(/[,，、]/)
    .map((item) => item.trim())
    .filter(Boolean);
  return out.length > 0 ? out : undefined;
}

function asRecordArray(value: unknown): Record<string, unknown>[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((item): item is Record<string, unknown> =>
    typeof item === 'object' && item !== null && !Array.isArray(item),
  );
  return out.length > 0 ? out : undefined;
}

function asAfterLine(value: unknown): number | 'end' | undefined {
  if (value === 'end') return 'end';
  const n = asInt(value);
  return n && n > 0 ? n : undefined;
}

function asFigurePosition(value: unknown): 'left' | 'center' | 'right' | undefined {
  if (value === 'left' || value === 'center' || value === 'right') return value;
  return undefined;
}

function requireProject(ctx: ToolContext): string {
  if (!ctx.projectPath) throw new Error('当前没有打开的项目，无法读取项目数据。');
  return ctx.projectPath;
}

async function resolveAttachment(ctx: ToolContext, input: unknown, tool: string) {
  const projectPath = requireProject(ctx);
  const id = asString(input);
  if (!id) throw new Error(`${tool} 需要参考文件 id。可先调用 list_reference_files 获取。`);
  // Resolve against the attached set only. A stored-but-unattached file is
  // out of scope for this turn and must not be readable by id or by name.
  const attached = ctx.attachedUploadIds ?? [];
  if (attached.length === 0) {
    throw new Error('用户本轮没有附加任何参考资料，没有可读取的文件。请直接基于项目内容作答。');
  }
  const uploads = (await listAiUploads(projectPath)).filter((upload) =>
    attached.includes(upload.id),
  );
  const match = uploads.find((upload) => upload.id === id || upload.name === id);
  if (!match) {
    const names = uploads.map((upload) => `${upload.name}（id: ${upload.id}）`).join('、');
    throw new Error(`「${id}」不在本条消息附加的参考资料中。本轮可读取：${names || '无'}。`);
  }
  return { projectPath, id: match.id };
}

function numberScript(content: string, fromLine = 1, maxLines = SCENE_READ_MAX_LINES): {
  text: string;
  totalLines: number;
  truncated: boolean;
} {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const start = Math.max(1, fromLine);
  const end = Math.min(lines.length, start + maxLines - 1);
  const slice = lines.slice(start - 1, end).map((line, i) => `${start + i}: ${line}`);
  return {
    text: slice.join('\n'),
    totalLines: lines.length,
    truncated: end < lines.length || start > 1,
  };
}

interface FigureMeta {
  character: string;
  emotion: string;
}

interface FigureSpriteSummary {
  emotion: string;
  file: string;
  resolvedFile: string;
  scriptFile: string;
  available: boolean;
  prompt?: string;
}

/** Map each figure asset (by basename) to its owning character + emotion. */
function buildFigureMeta(characters: Character[], assets: AssetInfo[]): Map<string, FigureMeta> {
  const figures = assets.filter((a) => a.category === 'figure');
  const byTail = new Map<string, FigureMeta>();
  for (const character of characters) {
    for (const sprite of character.sprites) {
      const file = resolveSpriteFile(character, sprite, figures);
      if (!file) continue;
      byTail.set(figureFileTail(file), { character: character.name, emotion: sprite.emotion || '默认' });
    }
  }
  return byTail;
}

function summarizeAssets(
  assets: AssetInfo[],
  query: string | undefined,
  metadata: AssetMetadata | undefined,
  figureMeta: Map<string, FigureMeta> | undefined,
): unknown {
  const normalizedQuery = query?.normalize('NFKC').toLowerCase();
  const keywords = normalizedQuery?.split(/\s+/u) ?? [];
  const list = assets.flatMap(({ name, category }) => {
    const figure = category === 'figure' ? figureMeta?.get(figureFileTail(name)) : undefined;
    const alias = metadata && assetMetadataEntry(metadata.aliases, category, name);
    const description = metadata && assetMetadataEntry(metadata.descriptions, category, name);
    const tags = (metadata && assetMetadataEntry(metadata.tags, category, name)) ?? [];
    if (normalizedQuery) {
      const fields = [name, category, alias ?? '', description ?? '', figure?.character ?? '',
        figure?.emotion ?? '', ...tags, tags.join('')]
        .map((value) => value.normalize('NFKC').toLowerCase());
      if (!fields.some((value) => value.includes(normalizedQuery))
          && !keywords.every((keyword) => fields.some((value) => value.includes(keyword)))) {
        return [];
      }
    }
    return [{
      name, category, ...figure,
      ...(alias ? { alias } : {}),
      ...(description ? { description: description.slice(0, 240) } : {}),
      ...(tags.length > 0 ? { tags: tags.slice(0, 12) } : {}),
    }];
  });
  const truncated = list.length > ASSET_LIST_LIMIT;
  return {
    total: list.length,
    truncated,
    assets: list.slice(0, ASSET_LIST_LIMIT),
  };
}

function summarizeCharacterForAi(character: Character, figureAssets: AssetInfo[]): Character & { sprites: FigureSpriteSummary[] } {
  return {
    ...character,
    sprites: character.sprites.map((sprite) => {
      const resolvedFile = resolveSpriteFile(character, sprite, figureAssets);
      return {
        emotion: sprite.emotion,
        file: sprite.file,
        resolvedFile,
        scriptFile: resolvedFile || sprite.file,
        available: Boolean(resolvedFile || sprite.file),
        prompt: sprite.prompt,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Read tools
// ---------------------------------------------------------------------------

const KNOWN_WEBGAL_COMMANDS = new Set<string>([
  'say',
  'changeBg',
  'changeFigure',
  'miniAvatar',
  'changeScene',
  'callScene',
  'end',
  'bgm',
  'playEffect',
  'playVideo',
  'label',
  'jumpLabel',
  'setVar',
  'setTextbox',
  'getUserInput',
  'intro',
  'setAnimation',
  'setTransform',
  'unlockCg',
  'unlockBgm',
  'choose',
]);

function delimiterPositions(source: string, delimiter: string): number[] {
  const positions: number[] = [];
  let escaped = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === delimiter) positions.push(i);
  }
  return positions;
}

function splitUnescaped(source: string, delimiter: string): string[] {
  const positions = delimiterPositions(source, delimiter);
  const values: string[] = [];
  let start = 0;
  for (const index of positions) {
    values.push(source.slice(start, index));
    start = index + delimiter.length;
  }
  values.push(source.slice(start));
  return values;
}

function unescapeLiteral(value: string): string {
  let out = '';
  let escaped = false;
  for (const ch of value) {
    if (escaped) {
      out += ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else {
      out += ch;
    }
  }
  if (escaped) out += '\\';
  return out;
}

function decodeResourcePath(value: string): string {
  const unescaped = unescapeLiteral(value);
  if (unescaped.startsWith('http://') || unescaped.startsWith('https://')) {
    return unescaped;
  }
  try {
    return decodeURIComponent(unescaped);
  } catch {
    return unescaped;
  }
}

function parseWebGalFlags(raw: string): { content: string; flags: WebGalFlag[] } {
  const starts = delimiterPositions(raw, '-').filter((index) => {
    const precededByBoundary = index === 0 || /\s/.test(raw[index - 1] ?? '');
    const followedByAlpha = /^[A-Za-z]$/.test(raw[index + 1] ?? '');
    return precededByBoundary && followedByAlpha;
  });
  const flags: WebGalFlag[] = starts.map((start, i) => {
    const end = starts[i + 1] ?? raw.length;
    const body = raw.slice(start, end).trim().replace(/^-+/, '');
    const eqPos = body.indexOf('=');
    if (eqPos !== -1) {
      return {
        key: body.slice(0, eqPos).trim(),
        value: body.slice(eqPos + 1).trim(),
      };
    }
    return { key: body, value: true };
  });
  const content = raw.slice(0, starts[0] ?? raw.length).trim();
  return { content, flags };
}

function parseWebGalChoices(raw: string): ChoiceBranch[] {
  return splitUnescaped(raw, '|').map((part) => {
    const trimmed = part.trim();
    const colons = delimiterPositions(trimmed, ':');
    const pos = colons[colons.length - 1];
    if (pos !== undefined && pos > 0) {
      const rawTarget = trimmed.slice(pos + 1).trim();
      return {
        text: trimmed.slice(0, pos).trim(),
        target: rawTarget.includes('.') ? decodeResourcePath(rawTarget) : rawTarget,
      };
    }
    return { text: trimmed, target: '' };
  });
}

function parseWebGalLineFallback(line: string, index: number): WebGalNode | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(';')) {
    return {
      id: String(index + 1),
      type: 'comment',
      content: trimmed.slice(1).trim(),
      flags: [],
      position: { x: 0, y: 0 },
      connections: [],
    };
  }
  const semiPos = delimiterPositions(trimmed, ';')[0];
  const body = (semiPos !== undefined ? trimmed.slice(0, semiPos) : trimmed).trim();
  if (!body) return null;

  const colonPos = delimiterPositions(body, ':')[0];
  if (colonPos === undefined) {
    if (body === 'end' || /^end\s+-/.test(body)) {
      const parsed = parseWebGalFlags(body.slice('end'.length));
      return {
        id: String(index + 1),
        type: 'end',
        content: '',
        flags: parsed.flags,
        position: { x: 0, y: 0 },
        connections: [],
      };
    }
    const parsed = parseWebGalFlags(body);
    return {
      id: String(index + 1),
      type: 'dialogue',
      content: parsed.content,
      flags: parsed.flags,
      position: { x: 0, y: 0 },
      connections: [],
    };
  }

  const prefix = body.slice(0, colonPos).trim();
  const rest = body.slice(colonPos + 1).trim();
  const parsed = parseWebGalFlags(rest);
  if (!prefix) {
    return {
      id: String(index + 1),
      type: 'narrator',
      content: parsed.content,
      flags: parsed.flags,
      position: { x: 0, y: 0 },
      connections: [],
    };
  }

  if (KNOWN_WEBGAL_COMMANDS.has(prefix)) {
    const type: WebGalCommandType =
      prefix === 'say' ? 'dialogue' : (prefix as WebGalCommandType);
    const node: WebGalNode = {
      id: String(index + 1),
      type,
      content: parsed.content,
      flags: parsed.flags,
      position: { x: 0, y: 0 },
      connections: [],
    };
    if (type === 'changeScene' || type === 'callScene') {
      node.targetScene = decodeResourcePath(parsed.content);
    } else if (type === 'choose') {
      node.choices = parseWebGalChoices(parsed.content);
    } else if (type === 'intro') {
      node.introLines = splitUnescaped(parsed.content, '|').map((s) => s.trim());
    }
    return node;
  }

  return {
    id: String(index + 1),
    type: 'dialogue',
    character: prefix,
    content: parsed.content,
    flags: parsed.flags,
    position: { x: 0, y: 0 },
    connections: [],
  };
}

function parseScriptNodesFallback(source: string): WebGalNode[] {
  const nodes: WebGalNode[] = [];
  for (const line of source.replace(/\r\n/g, '\n').split('\n')) {
    const node = parseWebGalLineFallback(line, nodes.length);
    if (node) nodes.push(node);
  }
  return nodes;
}

async function inferSceneMetadata(content: string): Promise<{
  inferredChapter: string;
  totalLines: number;
  nextScenes: string[];
}> {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const ipcNodes = await parseScene(content).catch(() => undefined);
  const hasParsedCommandNodes =
    Array.isArray(ipcNodes) &&
    (ipcNodes.some((node) => node.type !== 'comment') ||
      lines.every((raw) => !raw.trim() || raw.trim().startsWith(';')));
  const nodes = hasParsedCommandNodes ? ipcNodes : parseScriptNodesFallback(content);

  let inferredChapter = '';
  for (const node of nodes) {
    if (!inferredChapter && node.type === 'comment') {
      const match = /^ollaic\s+agent\s+scene\s*:\s*(.+)$/i.exec(node.content.trim());
      if (match?.[1]?.trim()) inferredChapter = match[1].trim();
    } else if (!inferredChapter && node.type === 'intro') {
      const introText = (node.introLines?.[0] ?? node.content.split('|')[0])?.trim();
      if (introText) inferredChapter = introText;
    }
  }

  const nextScenes: string[] = [];
  for (const link of extractSceneLinks(nodes)) {
    const cleaned = link.target.trim();
    if (!cleaned) continue;
    const normalized = cleaned.endsWith('.txt') ? cleaned : `${cleaned}.txt`;
    if (!nextScenes.includes(normalized)) nextScenes.push(normalized);
  }

  return {
    inferredChapter,
    totalLines: lines.length,
    nextScenes,
  };
}

function orderSceneSummaries<
  T extends { file: string; nextScenes: string[] },
>(scenes: T[]): T[] {
  if (scenes.length <= 1) return scenes;
  const byFile = new Map(scenes.map((scene) => [scene.file, scene]));
  const incomingCount = new Map<string, number>();
  for (const scene of scenes) incomingCount.set(scene.file, 0);
  for (const scene of scenes) {
    for (const next of scene.nextScenes) {
      if (byFile.has(next) && next !== scene.file) {
        incomingCount.set(next, (incomingCount.get(next) ?? 0) + 1);
      }
    }
  }

  const ordered: T[] = [];
  const visited = new Set<string>();
  const visitBfs = (startFile: string) => {
    const queue = [startFile];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      const item = byFile.get(current);
      if (!item) continue;
      visited.add(current);
      ordered.push(item);
      for (const next of item.nextScenes) {
        if (!visited.has(next) && byFile.has(next)) queue.push(next);
      }
    }
  };

  if (byFile.has('start.txt')) visitBfs('start.txt');
  const roots = scenes
    .filter((scene) => !visited.has(scene.file) && (incomingCount.get(scene.file) ?? 0) === 0)
    .sort((a, b) => a.file.localeCompare(b.file));
  for (const root of roots) visitBfs(root.file);
  for (const scene of scenes) {
    if (!visited.has(scene.file)) visitBfs(scene.file);
  }
  return ordered;
}

const readTools: AgentTool[] = [
  {
    name: 'list_scenes',
    description: '列出项目中所有场景，给出文件名与对应的章节名/大纲。调用其它工具（read_scene/edit_scene）时用 file 文件名；章节名/大纲仅供你理解剧情结构。',
    kind: 'read',
    schema: { type: 'object', properties: {}, required: [] },
    run: async (_args, ctx) => {
      const projectPath = requireProject(ctx);
      const diskFiles = await listScenes(sceneDir(projectPath));
      const files = Array.from(new Set([...diskFiles, ...(ctx.stagedSceneContents?.keys() ?? [])]));
      // Pair each filename with its chapter/outline header, inferred title, line count, and outgoing transitions.
      const rawScenes = await Promise.all(files.map(async (file) => {
        try {
          const content =
            ctx.stagedSceneContents?.get(file)
            ?? (await readFileText(await getScenePath(projectPath, file)));
          const header = parseSceneHeader(content);
          const meta = await inferSceneMetadata(content);
          return {
            file,
            chapter: header.chapter || meta.inferredChapter || '',
            outline: header.outline ?? '',
            totalLines: meta.totalLines,
            nextScenes: meta.nextScenes,
            ...(file === ctx.currentSceneName ? { current: true } : {}),
          };
        } catch {
          return {
            file,
            chapter: '',
            outline: '',
            totalLines: 0,
            nextScenes: [],
            ...(file === ctx.currentSceneName ? { current: true } : {}),
          };
        }
      }));
      return {
        currentScene: ctx.currentSceneName || undefined,
        scenes: orderSceneSummaries(rawScenes),
      };
    },
  },
  {
    name: 'read_scene',
    description:
      '读取某个场景文件的带行号脚本内容。可用 fromLine/maxLines 分页，避免一次返回过长。返回行号对应 WebGAL txt 行号。',
    kind: 'read',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '场景文件名，如 start.txt' },
        fromLine: { type: 'integer', description: '起始行号（默认 1）' },
        maxLines: { type: 'integer', description: `最多返回行数（默认 ${SCENE_READ_MAX_LINES}）` },
      },
      required: ['name'],
    },
    run: async (args, ctx) => {
      const projectPath = requireProject(ctx);
      const name = asString(args.name);
      if (!name) throw new Error('read_scene 需要场景文件名 name。');
      const stagedContent = ctx.stagedSceneContents?.get(name);
      const activeScene = name === ctx.currentSceneName ? ctx.currentSceneContext : undefined;
      const fromLine = asInt(args.fromLine) ?? 1;
      if (stagedContent === undefined && activeScene?.fullyIncluded && fromLine <= 1) {
        const totalLines = activeScene.source.split('\n').length;
        return {
          name,
          alreadyInSystemContext: true,
          totalLines,
          truncated: false,
          note: `场景 ${name}（共 ${totalLines} 行）的完整带行号脚本已在系统提示词「当前场景脚本」中提供，请直接引用其中的行号与内容，无需重复读取。`,
        };
      }
      const content = stagedContent ?? activeScene?.source
        ?? await readFileText(await getScenePath(projectPath, name));
      const numbered = numberScript(content, fromLine, asInt(args.maxLines) ?? SCENE_READ_MAX_LINES);
      return { name, ...numbered };
    },
  },
  {
    name: 'search_assets',
    description:
      '查询素材库可用文件。可按 category（background/figure/bgm/vocal/video）筛选，query 匹配文件名、别名、描述和标签，多个关键词用空格分隔。引用素材时只能使用这里返回的 name。figure（立绘）会附带其所属 character（角色）与 emotion（表情），插入 changeFigure 时优先用 get_character 的 sprites 选定表情。',
    kind: 'read',
    schema: {
      type: 'object',
      properties: {
        category: { type: 'string', description: '素材类别，省略则查全部' },
        query: { type: 'string', description: '文件名或素材关键词，例如「雨夜 教室」' },
      },
      required: [],
    },
    run: async (args, ctx) => {
      const projectPath = requireProject(ctx);
      const category = asString(args.category);
      const [assets, metadata] = await Promise.all([
        category ? listAssets(projectPath, category) : listAllAssets(projectPath),
        loadAssetMetadata(projectPath).catch(() => undefined),
      ]);
      // For figures, annotate each file with its owning character + emotion so
      // the model picks expressions, not bare filenames.
      const wantsFigures = !category || category === 'figure' || category.startsWith('figure');
      const figureMeta = wantsFigures
        ? buildFigureMeta(await listCharacters(projectPath), assets)
        : undefined;
      return summarizeAssets(assets, asString(args.query), metadata, figureMeta);
    },
  },
  {
    name: 'list_characters',
    description: '列出项目中的角色（id 与名字）。',
    kind: 'read',
    schema: { type: 'object', properties: {}, required: [] },
    run: async (_args, ctx) => {
      const projectPath = requireProject(ctx);
      const characters = await listCharacterNames(projectPath);
      return { characters };
    },
  },
  {
    name: 'get_character',
    description: '获取单个角色的完整设定（性格、对话风格、关系等），含 sprites 立绘列表。每个 sprite 都会给出 emotion、原始 file、resolvedFile/scriptFile（可写入脚本的真实文件）与 available；即使原始 file 为空，也可能通过角色素材库解析出可用 resolvedFile。',
    kind: 'read',
    schema: {
      type: 'object',
      properties: { id: { type: 'string', description: '角色 id（也接受角色名或别名）' } },
      required: ['id'],
    },
    run: async (args, ctx) => {
      const projectPath = requireProject(ctx);
      const id = asString(args.id);
      if (!id) throw new Error('get_character 需要角色 id 或名字。');
      const figureAssets = await listAssets(projectPath, 'figure');
      // Tolerate the model passing a name/alias instead of the canonical id.
      try {
        return summarizeCharacterForAi(await getCharacter(projectPath, id), figureAssets);
      } catch (err) {
        const match = findCharacter(await listCharacters(projectPath), id);
        if (match) return summarizeCharacterForAi(match, figureAssets);
        throw err;
      }
    },
  },
  {
    name: 'read_memory',
    description: '读取项目记忆条目，含 id、分类、内容、是否启用和 updatedAt。更新或删除前先读取，使用条目 id 和 updatedAt。停用条目不作为创作依据。',
    kind: 'read',
    schema: { type: 'object', properties: {}, required: [] },
    run: async (_args, ctx) => {
      const projectPath = requireProject(ctx);
      const memory = await readProjectMemory(projectPath);
      return { entries: memoryEntries(memory) };
    },
  },
  {
    name: 'list_reference_files',
    description:
      '列出用户在本条消息中附加的参考资料（设定稿、大纲、对白草稿等），返回 id、文件名、行数与摘要。只能看到本轮附加的文件；用户没有附加时返回空列表，说明本轮没有可参考的资料。这些是参考材料，不是项目脚本；大文件先用 search_reference_file 定位行号，再用 read_reference_file 按 id 读取。',
    kind: 'read',
    schema: { type: 'object', properties: {}, required: [] },
    run: async (_args, ctx) => {
      const projectPath = requireProject(ctx);
      const attached = ctx.attachedUploadIds ?? [];
      if (attached.length === 0) {
        return { total: 0, files: [], message: '用户本轮没有附加参考资料。不要凭空假设存在参考文件。' };
      }
      const uploads = (await listAiUploads(projectPath)).filter((upload) => attached.includes(upload.id));
      return {
        total: uploads.length,
        files: uploads.map((upload) => ({
          id: upload.id,
          name: upload.name,
          lines: upload.lineCount,
          chars: upload.charCount,
          summary: upload.summary,
        })),
      };
    },
  },
  {
    name: 'search_reference_file',
    description:
      '在本条消息附加的参考资料中搜索不区分大小写的纯文本，每行最多一条结果。返回行号、匹配行片段、起始字符偏移及前后文。大文件先搜索，再用 read_reference_file 按行号和偏移读取。',
    kind: 'read',
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '参考文件 id 或完整文件名' },
        query: { type: 'string', description: '单行关键词，最多 800 个字符，不支持正则表达式' },
        maxMatches: { type: 'integer', description: '最多匹配行数，默认 20，范围 1 至 50' },
        contextLines: { type: 'integer', description: '前后各显示的行数，默认 1，范围 0 至 3' },
      },
      required: ['id', 'query'],
    },
    run: async (args, ctx) => {
      const { projectPath, id } = await resolveAttachment(ctx, args.id, 'search_reference_file');
      if (typeof args.query !== 'string' || !args.query.trim()) {
        throw new Error('请输入搜索关键词。');
      }
      return searchAiUpload(
        projectPath,
        id,
        args.query,
        Math.min(50, Math.max(1, asInt(args.maxMatches) ?? 20)),
        Math.min(3, Math.max(0, asInt(args.contextLines) ?? 1)),
      );
    },
  },
  {
    name: 'read_reference_file',
    description:
      '大文件先用 search_reference_file 定位行号。读取本条消息附加的参考资料正文，可用 fromLine/maxLines 分页；超长单行可用返回的 nextLine/nextChar 游标继续读取。返回内容自动截断以控制上下文长度。只能读取用户本轮附加的文件。参考资料只用于理解作者意图，不要当作可直接写入的脚本；要落到项目里必须再调用写入工具生成预览。',
    kind: 'read',
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '参考文件 id（也接受完整文件名）' },
        fromLine: { type: 'integer', description: '起始行号（默认 1）' },
        maxLines: { type: 'integer', description: `最多返回行数（默认 ${REFERENCE_READ_MAX_LINES}）` },
        fromChar: { type: 'integer', description: '首行的零基字符偏移，用于继续读取超长单行' },
      },
      required: ['id'],
    },
    run: async (args, ctx) => {
      const { projectPath, id } = await resolveAttachment(ctx, args.id, 'read_reference_file');
      return readAiUpload(
        projectPath,
        id,
        asInt(args.fromLine) ?? 1,
        asInt(args.maxLines) ?? REFERENCE_READ_MAX_LINES,
        asInt(args.fromChar) ?? 0,
      );
    },
  },
];

// ---------------------------------------------------------------------------
// Write tools — staged into the change set, not executed here.
// ---------------------------------------------------------------------------

/** Staged write payloads, discriminated by the originating tool name. */
export type StagedWrite =
  | { tool: 'edit_scene'; file: string; patches: EditorPatch[] }
  | { tool: 'set_scene_header'; file: string; chapter?: string; outline?: string }
  | { tool: 'insert_dialogue_block'; file: string; afterLine: number | 'end'; anchorText?: string; lines: Record<string, unknown>[] }
  | { tool: 'create_branch'; file: string; afterLine: number | 'end'; anchorText?: string; choices: Record<string, unknown>[] }
  | {
      tool: 'insert_figure';
      file: string;
      afterLine: number | 'end';
      anchorText?: string;
      character: string;
      emotion: string;
      position?: 'left' | 'center' | 'right';
      next?: boolean;
      figureId?: string;
    }
  | { tool: 'create_character'; draft: Record<string, unknown> }
  | { tool: 'plan_character_sprites'; character: string; sprites: Record<string, unknown>[] }
  | { tool: 'plan_assets'; assets: Record<string, unknown>[] }
  | { tool: 'edit_character'; id: string; partial: Record<string, unknown> }
  | { tool: 'edit_memory'; partial: Record<string, unknown> }
  | { tool: 'create_scene'; name: string; chapter?: string; outline?: string };

const writeTools: AgentTool[] = [
  {
    name: 'edit_scene',
    description:
      '对某个场景文件应用补丁。file 为场景文件名。每个 patch 必须含 type 字段：' +
      'insert 用 afterLine（正整数或字符串 "end"）+ text；' +
      'delete 用 startLine + endLine；' +
      'replace 用 startLine + endLine + text。' +
      '行号对应该场景 read_scene 返回的 txt 行号（从 1 开始的整数，不能省略、不能为 null）。' +
      '尽量提供 anchorText（原样复制目标行）以兜底行号漂移。text 为 WebGAL txt，多行用 \\n 分隔。' +
      '背景素材可用真实文件名；缺少背景时先调用 plan_assets，再引用同一 targetStem 的 .png 文件名。修改先生成预览供用户确认。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: '目标场景文件名' },
        patches: {
          type: 'array',
          description: '补丁数组，按出现顺序应用',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['insert', 'delete', 'replace'], description: '补丁类型' },
              afterLine: {
                description: 'insert 专用：在该 txt 行号之后插入；可为正整数，或字符串 "end" 表示文件末尾',
              },
              startLine: { type: 'integer', minimum: 1, description: 'delete/replace 专用：起始 txt 行号（含）' },
              endLine: { type: 'integer', minimum: 1, description: 'delete/replace 专用：结束 txt 行号（含）' },
              anchorText: { type: 'string', description: '目标行原文，用于行号漂移兜底' },
              text: { type: 'string', description: 'insert/replace 专用：写入的 WebGAL txt，多行用 \\n 分隔' },
            },
            required: ['type'],
          },
        },
      },
      required: ['file', 'patches'],
    },
    run: async (args) => {
      const file = asString(args.file);
      if (!file) throw new Error('edit_scene 需要 file。');
      if (!Array.isArray(args.patches) || args.patches.length === 0) {
        throw new Error('edit_scene 的 patches 必须是非空数组。');
      }
      // The model puts `file` at the top level (one edit_scene = one file), but
      // EditorPatch (and downstream applyEditorPatches) expects `file` on each
      // patch. Inject it before validating/staging.
      const patches = args.patches.map((p) =>
        p && typeof p === 'object' ? { ...(p as Record<string, unknown>), file } : p,
      );
      const invalid = patches.findIndex((p) => !isEditorPatch(p));
      if (invalid >= 0) {
        throw new Error(
          `patches[${invalid}] 字段不合法。每个 patch 必须含 type，且：` +
          'insert 需 afterLine(正整数或"end")与 text；delete 需 startLine 与 endLine(正整数)；' +
          'replace 需 startLine、endLine(正整数)与 text。行号必须是从 1 开始的整数，不能省略或为 null。',
        );
      }
      return { tool: 'edit_scene', file, patches: patches as EditorPatch[] } satisfies StagedWrite;
    },
  },
  {
    name: 'set_scene_header',
    description:
      '设置某个场景的章节名和/或大纲。用于组织故事结构，不要再手写注释行改章节/大纲。修改先进入预览。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: '目标场景文件名' },
        chapter: { type: 'string', description: '章节名；省略表示不改' },
        outline: { type: 'string', description: '场景大纲/简述；省略表示不改' },
      },
      required: ['file'],
    },
    run: async (args) => {
      const file = asString(args.file);
      if (!file) throw new Error('set_scene_header 需要 file。');
      const chapter = asString(args.chapter);
      const outline = asString(args.outline);
      if (!chapter && !outline) throw new Error('set_scene_header 至少需要 chapter 或 outline。');
      return { tool: 'set_scene_header', file, chapter, outline } satisfies StagedWrite;
    },
  },
  {
    name: 'insert_dialogue_block',
    description:
      '向场景插入一段结构化剧情块。用于连续写入旁白、对白、背景、BGM、音效、跳转、结束等常见 WebGAL 内容，系统会生成合法 txt。真实素材先用 search_assets 查询；缺少背景时先调用 plan_assets，再在 background.asset 填同一 targetStem 的 .png 文件名。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: '目标场景文件名' },
        afterLine: { description: '在该 txt 行号之后插入；可为正整数，或字符串 "end" 表示文件末尾' },
        anchorText: { type: 'string', description: 'afterLine 对应行原文，用于行号漂移兜底' },
        lines: {
          type: 'array',
          description: '剧情行数组',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['narrator', 'dialogue', 'intro', 'background', 'figure', 'bgm', 'effect', 'video', 'jump', 'call', 'label', 'end', 'comment'] },
              text: { type: 'string', description: '旁白/对白/intro/注释文本' },
              character: { type: 'string', description: 'dialogue/figure 专用角色名' },
              emotion: { type: 'string', description: 'figure 专用表情名' },
              position: { type: 'string', enum: ['left', 'center', 'right'] },
              asset: { type: 'string', description: 'background/bgm/effect/video/figure 专用素材文件名；background 可用真实文件名，或同一轮 plan_assets 返回的 scriptAsset；figure 可省略，由角色+表情解析' },
              target: { type: 'string', description: 'jump/call 目标场景文件名' },
              label: { type: 'string', description: 'label 名称' },
              next: { type: 'boolean', description: '素材命令是否加 -next，默认 true' },
            },
            required: ['type'],
          },
        },
      },
      required: ['file', 'afterLine', 'lines'],
    },
    run: async (args) => {
      const file = asString(args.file);
      if (!file) throw new Error('insert_dialogue_block 需要 file。');
      const afterLine = asAfterLine(args.afterLine);
      if (!afterLine) throw new Error('insert_dialogue_block 需要 afterLine（正整数或 "end"）。');
      const lines = asRecordArray(args.lines);
      if (!lines) throw new Error('insert_dialogue_block 需要非空 lines。');
      return { tool: 'insert_dialogue_block', file, afterLine, anchorText: asString(args.anchorText), lines } satisfies StagedWrite;
    },
  },
  {
    name: 'create_branch',
    description:
      '在当前/指定场景插入选项分支，并暂存创建每个目标场景。只用于目标场景尚不存在的分支。若目标场景已存在，用 edit_scene 插入 choose，再用 insert_dialogue_block 填写已有场景。choices 中每项包含 text、targetScene、可选 chapter/outline/contentLines。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: '插入 choose 的源场景文件名' },
        afterLine: { description: '在该 txt 行号之后插入 choose；可为正整数，或字符串 "end" 表示文件末尾' },
        anchorText: { type: 'string', description: 'afterLine 对应行原文，用于行号漂移兜底' },
        choices: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: '选项显示文本' },
              targetScene: { type: 'string', description: '目标场景文件名，可不含 .txt' },
              chapter: { type: 'string', description: '目标场景章节名' },
              outline: { type: 'string', description: '目标场景大纲' },
              contentLines: { type: 'array', description: '可选：目标场景初始剧情行，格式同 insert_dialogue_block.lines', items: { type: 'object' } },
            },
            required: ['text', 'targetScene'],
          },
        },
      },
      required: ['file', 'afterLine', 'choices'],
    },
    run: async (args) => {
      const file = asString(args.file);
      if (!file) throw new Error('create_branch 需要 file。');
      const afterLine = asAfterLine(args.afterLine);
      if (!afterLine) throw new Error('create_branch 需要 afterLine（正整数或 "end"）。');
      const choices = asRecordArray(args.choices);
      if (!choices || choices.length < 2) throw new Error('create_branch 至少需要两个 choices。');
      return { tool: 'create_branch', file, afterLine, anchorText: asString(args.anchorText), choices } satisfies StagedWrite;
    },
  },
  {
    name: 'insert_figure',
    description:
      '插入角色立绘节点。优先使用这个工具，而不是手写 changeFigure 路径。' +
      '你只需要提供角色 character、表情 emotion、位置 position 和插入位置 afterLine；系统会从角色立绘库解析真实文件名并生成 WebGAL changeFigure 行。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: '目标场景文件名' },
        afterLine: {
          description: '在该 txt 行号之后插入；可为正整数，或字符串 "end" 表示文件末尾',
        },
        anchorText: { type: 'string', description: 'afterLine 对应行原文，用于行号漂移兜底' },
        character: { type: 'string', description: '角色名、角色 id 或别名' },
        emotion: { type: 'string', description: '角色 sprites 中的表情名，如 默认、微笑、生气' },
        position: { type: 'string', enum: ['left', 'center', 'right'], description: '立绘位置，默认 center' },
        next: { type: 'boolean', description: '是否追加 -next，默认 true' },
        figureId: { type: 'string', description: '可选：WebGAL figure id（对应 -id=xxx）' },
      },
      required: ['file', 'afterLine', 'character', 'emotion'],
    },
    run: async (args) => {
      const file = asString(args.file);
      if (!file) throw new Error('insert_figure 需要 file。');
      const afterLine = asAfterLine(args.afterLine);
      if (!afterLine) throw new Error('insert_figure 需要 afterLine（正整数或 "end"）。');
      const character = asString(args.character);
      if (!character) throw new Error('insert_figure 需要 character。');
      const emotion = asString(args.emotion);
      if (!emotion) throw new Error('insert_figure 需要 emotion。');
      return {
        tool: 'insert_figure',
        file,
        afterLine,
        anchorText: asString(args.anchorText),
        character,
        emotion,
        position: asFigurePosition(args.position),
        next: asBool(args.next),
        figureId: asString(args.figureId),
      } satisfies StagedWrite;
    },
  },
  {
    name: 'create_character',
    description:
      '新建一个角色设定卡。用于用户要求“创建/新增角色”时。只填写基础设定与可选表情槽（sprites 只写 emotion/prompt，不绑定素材文件）；创建先进入预览，用户确认后才落盘。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '角色主名称，会用于脚本对白' },
        aliases: { type: 'array', items: { type: 'string' }, description: '别名/昵称' },
        description: { type: 'string', description: '外观、身份或背景简述' },
        personality: { type: 'string', description: '性格特征' },
        stance: { type: 'string', description: '立场/阵营/道德倾向' },
        keywords: { type: 'array', items: { type: 'string' }, description: '标签关键词' },
        dialogueStyle: { type: 'string', description: '说话方式/口癖/语气指南' },
        gender: { type: 'string', description: '性别或性别表达' },
        age: { type: 'string', description: '年龄或年龄段' },
        voiceTimbre: { type: 'string', description: '可选 TTS 音色 id' },
        colorTheme: { type: 'string', description: '可选 CSS 颜色' },
        notes: { type: 'string', description: '补充备注' },
        sprites: {
          type: 'array',
          description: '可选表情槽，先不绑定 file；后续由素材生成/绑定流程补齐',
          items: {
            type: 'object',
            properties: {
              emotion: { type: 'string', description: '表情名，如 默认、微笑、生气' },
              prompt: { type: 'string', description: '该表情的生成提示词' },
            },
            required: ['emotion'],
          },
        },
      },
      required: ['name'],
    },
    run: async (args) => {
      const name = asString(args.name);
      if (!name) throw new Error('create_character 需要 name。');
      const draft: Record<string, unknown> = { name };
      for (const key of [
        'description',
        'personality',
        'stance',
        'dialogueStyle',
        'gender',
        'age',
        'voiceTimbre',
        'colorTheme',
        'notes',
      ]) {
        const value = asString(args[key]);
        if (value) draft[key] = value;
      }
      const aliases = asStringArray(args.aliases);
      if (aliases) draft.aliases = aliases;
      const keywords = asStringArray(args.keywords);
      if (keywords) draft.keywords = keywords;
      if (Array.isArray(args.sprites)) draft.sprites = args.sprites;
      return { tool: 'create_character', draft } satisfies StagedWrite;
    },
  },
  {
    name: 'plan_character_sprites',
    description:
      '给已有角色规划/追加表情槽与生图提示词，不调用生图模型、不绑定素材文件。用于先搭角色立绘框架，后续手动或生成素材再补 file。修改先进入预览。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        character: { type: 'string', description: '角色 id、名字或别名' },
        sprites: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              emotion: { type: 'string', description: '表情名，如 默认、微笑、生气' },
              prompt: { type: 'string', description: '该表情的生图提示词' },
            },
            required: ['emotion', 'prompt'],
          },
        },
      },
      required: ['character', 'sprites'],
    },
    run: async (args) => {
      const character = asString(args.character);
      if (!character) throw new Error('plan_character_sprites 需要 character。');
      const sprites = asRecordArray(args.sprites);
      if (!sprites) throw new Error('plan_character_sprites 需要非空 sprites。');
      return { tool: 'plan_character_sprites', character, sprites } satisfies StagedWrite;
    },
  },
  {
    name: 'edit_character',
    description:
      '修改某个角色的设定字段（如 personality、dialogueStyle、stance、description 等）。partial 只包含要改的字段。修改先进入预览，用户确认后才落盘。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '角色 id' },
        partial: { type: 'object', description: '要更新的字段集合' },
      },
      required: ['id', 'partial'],
    },
    run: async (args) => {
      const id = asString(args.id);
      if (!id) throw new Error('edit_character 需要角色 id。');
      const partial = (args.partial && typeof args.partial === 'object' ? args.partial : {}) as Record<string, unknown>;
      return { tool: 'edit_character', id, partial } satisfies StagedWrite;
    },
  },
  {
    name: 'plan_assets',
    description:
      '规划缺失的待生成图片素材卡，不创建真实文件。用于缺少背景/CG素材时先搭素材框架：填写 category(background 或 cg)、title、prompt、targetStem、可选 sceneFile/style/negativePrompt。若背景需要出现在脚本中，后续写 changeBg:<targetStem>.png -next; 或在 insert_dialogue_block 的 background.asset 使用 <targetStem>.png。立绘不要用此工具，改用 plan_character_sprites。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        assets: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: { type: 'string', enum: ['background', 'cg'], description: '素材类型；背景用 background，剧情画用 cg' },
              title: { type: 'string', description: '素材卡标题/用途名' },
              sceneFile: { type: 'string', description: '可选：关联场景文件名，如 start.txt' },
              targetStem: { type: 'string', description: '可选：建议生成文件名 stem，不含扩展名；脚本引用时使用 <targetStem>.png' },
              prompt: { type: 'string', description: '图片生成提示词，包含地点/时间/天气/氛围/镜头/主体' },
              style: { type: 'string', description: '可选：画风约束' },
              negativePrompt: { type: 'string', description: '可选：负面提示词' },
            },
            required: ['category', 'title', 'prompt'],
          },
        },
      },
      required: ['assets'],
    },
    run: async (args) => {
      const assets = asRecordArray(args.assets);
      if (!assets) throw new Error('plan_assets 需要非空 assets。');
      return { tool: 'plan_assets', assets } satisfies StagedWrite;
    },
  },
  {
    name: 'create_scene',
    description:
      '新建一个空场景文件，可选设置章节名(chapter)和大纲(outline)。建好后用 edit_scene 往里写内容（afterLine 用 "end" 追加）。新建先进入预览，用户确认后才落盘。',
    kind: 'write',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '场景文件名，可不含 .txt（会自动补全）' },
        chapter: { type: 'string', description: '可选：章节名' },
        outline: { type: 'string', description: '可选：本章大纲/简述' },
      },
      required: ['name'],
    },
    run: async (args) => {
      const name = asString(args.name);
      if (!name) throw new Error('create_scene 需要场景名 name。');
      return {
        tool: 'create_scene',
        name,
        chapter: asString(args.chapter),
        outline: asString(args.outline),
      } satisfies StagedWrite;
    },
  },
];

function memoryCategory(value: unknown): MemoryCategory {
  if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(MEMORY_CATEGORIES, value)) throw new Error('记忆分类无效。');
  return value as MemoryCategory;
}

const memoryTools: AgentTool[] = [
  {
    name: 'add_memory',
    description: '直接保存一条长期项目记忆，无需剧情审批。仅记录用户明确确认的设定、事实或偏好，不记录尚待审批的剧情、推测、临时任务或重复内容。',
    kind: 'memory',
    schema: { type: 'object', properties: {
      category: { type: 'string', enum: Object.keys(MEMORY_CATEGORIES) },
      content: { type: 'string', description: '一条明确、独立的事实或偏好，最多 4000 字' },
    }, required: ['category', 'content'] },
    run: async (args, ctx) => {
      const content = asString(args.content);
      if (!content) throw new Error('add_memory 需要非空 content。');
      return addMemoryEntry(requireProject(ctx), memoryCategory(args.category), content, 'agent');
    },
  },
  {
    name: 'update_memory',
    description: '直接更新已有项目记忆。用户纠正设定或偏好时更新原条目，避免重复。先 read_memory 获取 id 和 updatedAt；保留用户的停用状态。',
    kind: 'memory',
    schema: { type: 'object', properties: {
      id: { type: 'string' }, expectedUpdatedAt: { type: 'string', description: 'read_memory 返回的条目 updatedAt' },
      content: { type: 'string', description: '更新后的完整内容，最多 4000 字' },
      category: { type: 'string', enum: Object.keys(MEMORY_CATEGORIES) },
    }, required: ['id', 'expectedUpdatedAt', 'content'] },
    run: async (args, ctx) => {
      const id = asString(args.id);
      const revision = typeof args.expectedUpdatedAt === 'string' ? args.expectedUpdatedAt : undefined;
      const content = asString(args.content);
      if (!id || revision === undefined || !content) throw new Error('update_memory 需要 id、expectedUpdatedAt 和非空 content。');
      return updateMemoryEntry(requireProject(ctx), id, {
        content, ...(args.category !== undefined ? { category: memoryCategory(args.category) } : {}),
      }, 'agent', revision);
    },
  },
  {
    name: 'delete_memory',
    description: '直接删除过时、错误、重复或用户要求忘记的项目记忆。先 read_memory 获取 id 和 updatedAt。',
    kind: 'memory',
    schema: { type: 'object', properties: {
      id: { type: 'string' }, expectedUpdatedAt: { type: 'string', description: 'read_memory 返回的条目 updatedAt' },
    }, required: ['id', 'expectedUpdatedAt'] },
    run: async (args, ctx) => {
      const id = asString(args.id);
      const revision = typeof args.expectedUpdatedAt === 'string' ? args.expectedUpdatedAt : undefined;
      if (!id || revision === undefined) throw new Error('delete_memory 需要 id 和 expectedUpdatedAt。');
      return deleteMemoryEntry(requireProject(ctx), id, revision);
    },
  },
];

export const AGENT_TOOLS: AgentTool[] = [...readTools, ...writeTools, ...memoryTools];

const TOOL_BY_NAME = new Map(AGENT_TOOLS.map((t) => [t.name, t]));

export function getTool(name: string): AgentTool | undefined {
  return TOOL_BY_NAME.get(name);
}

/** Tool definitions sent to the model. */
export function toolDefs(): ToolDef[] {
  return AGENT_TOOLS.map((t) => ({ name: t.name, description: t.description, parameters: t.schema }));
}
