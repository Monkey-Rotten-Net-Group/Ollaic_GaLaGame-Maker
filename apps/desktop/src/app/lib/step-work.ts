/**
 * Readable view of what a pipeline step produced.
 *
 * A step's raw output is JSON written for machines. The author reviews the
 * work, so the inspector shows these views and keeps the JSON in the technical
 * details. A shape this module cannot read stays `unreadable` instead of being
 * rendered as a wall of braces.
 */

import type { BranchEdge, ChapterPlan } from './pipeline-types';

export interface AssetNeed {
  id: string;
  kind: string;
  targetStem: string;
  prompt: string;
  sceneRef: string | null;
  characterRef: string | null;
  emotion: string | null;
}

export interface SceneDraftSummary {
  sceneId: string;
  title: string;
  beatCount: number;
  excerpt: string;
}

/** What the author has to know about a step before trusting its result. */
export interface StepNotices {
  warnings: string[];
  downgrade: string | null;
  model: string | null;
}

export type StepWork = StepNotices &
  (
    | { kind: 'empty' }
    | { kind: 'text'; text: string }
    | { kind: 'unreadable' }
    | { kind: 'synopsis'; synopsis: string }
    | { kind: 'memory'; worldbook: string; glossary: [string, string][] }
    | { kind: 'outline'; chapters: ChapterPlan[]; routes: BranchEdge[] }
    | { kind: 'characters'; characters: { id: string; name: string }[] }
    | { kind: 'sceneDrafts'; drafts: SceneDraftSummary[] }
    | { kind: 'scenes'; files: { name: string; contentRef: string }[] }
    | { kind: 'assetPlan'; needs: AssetNeed[] }
    | { kind: 'assetQueue' }
  );

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function array(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function readNotices(output: Record<string, unknown>): StepNotices {
  return {
    warnings: (array(output.warnings) ?? []).filter(
      (warning): warning is string => typeof warning === 'string',
    ),
    downgrade: optionalText(output.downgrade),
    model: optionalText(output.model),
  };
}

function readMemory(output: Record<string, unknown>) {
  const worldbook = text(output.worldbook);
  if (worldbook === null) return null;
  const glossarySource = output.glossary;
  const glossary: [string, string][] = [];
  if (isRecord(glossarySource)) {
    for (const [term, definition] of Object.entries(glossarySource)) {
      const value = text(definition);
      if (value === null) return null;
      glossary.push([term, value]);
    }
  }
  return { kind: 'memory' as const, worldbook, glossary };
}

function readOutline(output: Record<string, unknown>) {
  const chapterItems = array(output.chapters);
  if (!chapterItems) return null;
  const chapters: ChapterPlan[] = [];
  for (const item of chapterItems) {
    if (!isRecord(item)) return null;
    const id = text(item.id);
    const title = text(item.title);
    if (id === null || title === null) return null;
    chapters.push({ id, title, summary: text(item.summary) ?? '' });
  }
  const routes: BranchEdge[] = [];
  const branches = output.branches;
  if (isRecord(branches)) {
    for (const item of array(branches.edges) ?? []) {
      if (!isRecord(item)) return null;
      const from = text(item.from);
      const to = text(item.to);
      if (from === null || to === null) return null;
      routes.push({
        from,
        to,
        choice: optionalText(item.choice),
        condition: optionalText(item.condition),
      });
    }
  }
  return { kind: 'outline' as const, chapters, routes };
}

function readCharacters(output: Record<string, unknown>) {
  const items = array(output.characters);
  if (!items) return null;
  const characters: { id: string; name: string }[] = [];
  for (const item of items) {
    if (!isRecord(item)) return null;
    const id = text(item.id);
    const name = text(item.name);
    if (id === null || name === null) return null;
    characters.push({ id, name });
  }
  return { kind: 'characters' as const, characters };
}

function readSceneDrafts(output: Record<string, unknown>) {
  const items = array(output.sceneDrafts);
  if (!items) return null;
  const drafts: SceneDraftSummary[] = [];
  for (const item of items) {
    if (!isRecord(item)) return null;
    const sceneId = text(item.sceneId);
    const title = text(item.title);
    const beatCount = count(item.beatCount);
    const excerpt = text(item.excerpt);
    if (
      sceneId === null ||
      title === null ||
      beatCount === null ||
      excerpt === null
    ) {
      return null;
    }
    drafts.push({ sceneId, title, beatCount, excerpt });
  }
  return { kind: 'sceneDrafts' as const, drafts };
}

function readScenes(output: Record<string, unknown>) {
  const items = array(output.scenes);
  if (!items) return null;
  const files: { name: string; contentRef: string }[] = [];
  for (const item of items) {
    if (!isRecord(item)) return null;
    const name = text(item.name);
    const contentRef = text(item.contentRef);
    if (name === null || contentRef === null) return null;
    files.push({ name, contentRef });
  }
  return { kind: 'scenes' as const, files };
}

function readAssetPlan(output: Record<string, unknown>) {
  const items = array(output.assetPlan);
  if (!items) return null;
  const needs: AssetNeed[] = [];
  for (const item of items) {
    if (!isRecord(item)) return null;
    const id = text(item.id);
    const kind = text(item.kind);
    const targetStem = text(item.targetStem);
    const prompt = text(item.prompt);
    if (id === null || kind === null || targetStem === null || prompt === null)
      return null;
    needs.push({
      id,
      kind,
      targetStem,
      prompt,
      sceneRef: optionalText(item.sceneRef),
      characterRef: optionalText(item.characterRef),
      emotion: optionalText(item.emotion),
    });
  }
  return { kind: 'assetPlan' as const, needs };
}

/** Parse a step's raw output into the view the author reviews. */
export function readStepWork(output: string | null | undefined): StepWork {
  if (!output || output.trim() === '') {
    return { kind: 'empty', warnings: [], downgrade: null, model: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return {
      kind: 'text',
      text: output,
      warnings: [],
      downgrade: null,
      model: null,
    };
  }
  if (!isRecord(parsed)) {
    return {
      kind: 'text',
      text: output,
      warnings: [],
      downgrade: null,
      model: null,
    };
  }
  const notices = readNotices(parsed);
  const synopsis = text(parsed.synopsis);
  if (synopsis !== null) return { kind: 'synopsis', synopsis, ...notices };
  const memory = readMemory(parsed);
  if (memory) return { ...memory, ...notices };
  const outline = readOutline(parsed);
  if (outline) return { ...outline, ...notices };
  const characters = readCharacters(parsed);
  if (characters) return { ...characters, ...notices };
  const sceneDrafts = readSceneDrafts(parsed);
  if (sceneDrafts) return { ...sceneDrafts, ...notices };
  const scenes = readScenes(parsed);
  if (scenes) return { ...scenes, ...notices };
  const assetPlan = readAssetPlan(parsed);
  if (assetPlan) return { ...assetPlan, ...notices };
  if (isRecord(parsed.assetQueue)) return { kind: 'assetQueue', ...notices };
  return { kind: 'unreadable', ...notices };
}
