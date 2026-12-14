/**
 * Where the author stopped in a project: the scene file, the index of the
 * command inside it, and the text of that command.
 *
 * The editor records the position while the author works and restores it when
 * the project reopens, so a returning author lands on the line they left. The
 * home screen reads the same record to say what the project was left at. The
 * index is the one the editor prints on its rows, so both screens name the
 * same line.
 */

export interface LastPosition {
  sceneFile: string;
  /** Zero-based command index; the editor shows it as `nodeIndex + 1`. */
  nodeIndex: number;
  text: string;
  character?: string;
}

const STORAGE_PREFIX = 'ollaic:last-position:';
const MAX_QUOTE_LENGTH = 40;

export function lastPositionStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`;
}

/** A stored record is only trusted when every field has the shape the editor wrote. */
function isLastPosition(value: unknown): value is LastPosition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  if (!('sceneFile' in value) || typeof value.sceneFile !== 'string') return false;
  if (!('nodeIndex' in value) || typeof value.nodeIndex !== 'number') return false;
  if (!Number.isInteger(value.nodeIndex) || value.nodeIndex < 0) return false;
  if (!('text' in value) || typeof value.text !== 'string') return false;
  if ('character' in value && value.character !== undefined && typeof value.character !== 'string') {
    return false;
  }
  return true;
}

export function readLastPosition(projectId: string): LastPosition | null {
  try {
    const raw = window.localStorage.getItem(lastPositionStorageKey(projectId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isLastPosition(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLastPosition(projectId: string, position: LastPosition): void {
  try {
    window.localStorage.setItem(lastPositionStorageKey(projectId), JSON.stringify(position));
  } catch {
    // Losing the resume point must never interrupt editing.
  }
}

export function clearLastPosition(projectId: string): void {
  try {
    window.localStorage.removeItem(lastPositionStorageKey(projectId));
  } catch {
    // Storage may be unavailable; nothing to clear then.
  }
}

/** The index to select again, or null when the scene or the file no longer matches. */
export function restoreNodeIndex(
  position: LastPosition | null,
  sceneFile: string,
  nodeCount: number,
): number | null {
  if (!position || position.sceneFile !== sceneFile) return null;
  return position.nodeIndex < nodeCount ? position.nodeIndex : null;
}

export interface LastPositionSummary {
  where: string;
  quote: string | null;
}

/** Home-screen wording: which line, and the line itself when it carries story text. */
export function summarizeLastPosition(position: LastPosition): LastPositionSummary {
  const where = `${position.sceneFile} 第 ${position.nodeIndex + 1} 行`;
  const text = position.text.trim().replace(/\s+/g, ' ');
  if (!text) return { where, quote: null };
  const clipped = text.length > MAX_QUOTE_LENGTH ? `${text.slice(0, MAX_QUOTE_LENGTH)}…` : text;
  const speaker = position.character?.trim();
  return { where, quote: speaker ? `${speaker}：${clipped}` : clipped };
}
