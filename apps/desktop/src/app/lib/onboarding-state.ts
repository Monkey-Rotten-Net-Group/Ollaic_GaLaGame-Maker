export type OnboardingPhase = 'home' | 'workspace';
export type OnboardingPhaseStatus = 'pending' | 'completed' | 'skipped';

export interface OnboardingState {
  version: 1;
  home: OnboardingPhaseStatus;
  workspace: OnboardingPhaseStatus;
  updatedAt: string | null;
}

export type OnboardingStorageAdapter = Pick<Storage, 'getItem' | 'setItem'>;

export const ONBOARDING_STORAGE_KEY = 'ollaic-onboarding-v1';

const VALID_STATUSES: ReadonlySet<string> = new Set(['pending', 'completed', 'skipped']);

export const DEFAULT_ONBOARDING_STATE: Readonly<OnboardingState> = {
  version: 1,
  home: 'pending',
  workspace: 'pending',
  updatedAt: null,
};

function getDefaultStorage(): OnboardingStorageAdapter | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function parsePhaseStatus(value: unknown): OnboardingPhaseStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value)
    ? (value as OnboardingPhaseStatus)
    : 'pending';
}

function parseStoredOnboardingState(raw: string | null): OnboardingState {
  if (!raw) return { ...DEFAULT_ONBOARDING_STATE };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { ...DEFAULT_ONBOARDING_STATE };
    }
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1) {
      return { ...DEFAULT_ONBOARDING_STATE };
    }
    return {
      version: 1,
      home: parsePhaseStatus(record.home),
      workspace: parsePhaseStatus(record.workspace),
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : null,
    };
  } catch {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
}

export function loadOnboardingState(storage?: OnboardingStorageAdapter | null): OnboardingState {
  const adapter = storage === undefined ? getDefaultStorage() : storage;
  if (!adapter) return { ...DEFAULT_ONBOARDING_STATE };
  try {
    return parseStoredOnboardingState(adapter.getItem(ONBOARDING_STORAGE_KEY));
  } catch {
    return {
      version: 1,
      home: 'skipped',
      workspace: 'skipped',
      updatedAt: null,
    };
  }
}

export function saveOnboardingState(
  state: OnboardingState,
  storage?: OnboardingStorageAdapter | null,
): boolean {
  const adapter = storage === undefined ? getDefaultStorage() : storage;
  if (!adapter) return false;
  try {
    adapter.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function shouldAutoStartOnboarding(
  phase: OnboardingPhase,
  storage?: OnboardingStorageAdapter | null,
): boolean {
  const adapter = storage === undefined ? getDefaultStorage() : storage;
  if (!adapter) return false;
  return loadOnboardingState(adapter)[phase] === 'pending';
}

export function completeOnboardingPhase(
  phase: OnboardingPhase,
  storage?: OnboardingStorageAdapter | null,
  now: () => string = () => new Date().toISOString(),
): OnboardingState {
  const current = loadOnboardingState(storage);
  const next: OnboardingState = {
    ...current,
    version: 1,
    [phase]: 'completed',
    updatedAt: now(),
  };
  saveOnboardingState(next, storage);
  return next;
}

export function skipOnboardingPhase(
  phase: OnboardingPhase,
  storage?: OnboardingStorageAdapter | null,
  now: () => string = () => new Date().toISOString(),
): OnboardingState {
  const current = loadOnboardingState(storage);
  const next: OnboardingState = {
    ...current,
    version: 1,
    [phase]: 'skipped',
    updatedAt: now(),
  };
  saveOnboardingState(next, storage);
  return next;
}

export function resetOnboardingPhase(
  phase?: OnboardingPhase,
  storage?: OnboardingStorageAdapter | null,
  now: () => string = () => new Date().toISOString(),
): OnboardingState {
  const current = loadOnboardingState(storage);
  const next: OnboardingState = phase
    ? {
        ...current,
        version: 1,
        [phase]: 'pending',
        updatedAt: now(),
      }
    : {
        version: 1,
        home: 'pending',
        workspace: 'pending',
        updatedAt: now(),
      };
  saveOnboardingState(next, storage);
  return next;
}

export function createCompletedOnboardingState(updatedAt: string | null = null): OnboardingState {
  return {
    version: 1,
    home: 'completed',
    workspace: 'completed',
    updatedAt,
  };
}
