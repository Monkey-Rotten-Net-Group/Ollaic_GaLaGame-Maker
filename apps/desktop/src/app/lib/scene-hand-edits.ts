/**
 * Tracks scenes the author saved by hand.
 *
 * A production rerun rewrites a scene file. The workflow has to know that a
 * file on disk is still exactly what the author last saved, so it can ask
 * before overwriting it. The marker stores a fingerprint of the saved text and
 * compares it with the file: once production rewrites the file the two differ
 * and the scene counts as untouched again.
 */

const STORAGE_KEY = 'ollaic:hand-saved-scenes';

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === 'string')
  );
}

function fnv1a(bytes: Uint8Array, seed: number): number {
  let hash = seed >>> 0;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** A short digest of the file text, used only to detect that it changed. */
export function sceneFingerprint(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const first = fnv1a(bytes, 0x811c9dc5).toString(16);
  const second = fnv1a(bytes, 0x9747b28c).toString(16);
  return `${bytes.length}:${first}:${second}`;
}

function storageKey(projectPath: string, file: string): string {
  return `${projectPath}::${file}`;
}

function readStore(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return isStringRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Record that the author saved this scene file with exactly this text. */
export function rememberHandSavedScene(
  projectPath: string,
  file: string,
  text: string,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const store = readStore();
    store[storageKey(projectPath, file)] = sceneFingerprint(text);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* A full or unavailable store only costs the overwrite warning. */
  }
}

/** Whether the file on disk is still the text the author saved by hand. */
export function isHandSavedScene(
  projectPath: string,
  file: string,
  currentText: string,
): boolean {
  const saved = readStore()[storageKey(projectPath, file)];
  return saved !== undefined && saved === sceneFingerprint(currentText);
}
