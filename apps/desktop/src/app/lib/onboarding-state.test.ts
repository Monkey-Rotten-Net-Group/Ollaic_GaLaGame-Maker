import { describe, expect, it } from 'vitest';
import {
  completeOnboardingPhase,
  createCompletedOnboardingState,
  loadOnboardingState,
  ONBOARDING_STORAGE_KEY,
  resetOnboardingPhase,
  saveOnboardingState,
  shouldAutoStartOnboarding,
  skipOnboardingPhase,
  type OnboardingStorageAdapter,
} from './onboarding-state';

function createMemoryStorage(initial: Record<string, string> = {}): OnboardingStorageAdapter & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('onboarding-state', () => {
  it('returns pending phases when storage is empty', () => {
    const storage = createMemoryStorage();
    expect(loadOnboardingState(storage)).toEqual({
      version: 1,
      home: 'pending',
      workspace: 'pending',
      updatedAt: null,
    });
    expect(shouldAutoStartOnboarding('home', storage)).toBe(true);
    expect(shouldAutoStartOnboarding('workspace', storage)).toBe(true);
  });

  it('recovers safely from corrupted JSON, wrong version, or invalid field values', () => {
    for (const raw of ['{invalid', 'null', '42', '{"version":2,"home":"completed"}']) {
      const storage = createMemoryStorage({ [ONBOARDING_STORAGE_KEY]: raw });
      expect(loadOnboardingState(storage)).toEqual({
        version: 1,
        home: 'pending',
        workspace: 'pending',
        updatedAt: null,
      });
    }

    const partialStorage = createMemoryStorage({
      [ONBOARDING_STORAGE_KEY]: JSON.stringify({
        version: 1,
        home: 'completed',
        workspace: 'unknown-status',
        updatedAt: 123,
      }),
    });
    expect(loadOnboardingState(partialStorage)).toEqual({
      version: 1,
      home: 'completed',
      workspace: 'pending',
      updatedAt: null,
    });
  });

  it('suppresses auto-start when storage access fails', () => {
    const failingStorage: OnboardingStorageAdapter = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    expect(shouldAutoStartOnboarding('home', failingStorage)).toBe(false);
    expect(shouldAutoStartOnboarding('workspace', failingStorage)).toBe(false);
    expect(saveOnboardingState(createCompletedOnboardingState(), failingStorage)).toBe(false);
    expect(shouldAutoStartOnboarding('home', null)).toBe(false);
  });

  it('persists home completion without affecting pending workspace phase', () => {
    const storage = createMemoryStorage();
    const state = completeOnboardingPhase('home', storage, () => '2026-12-14T00:00:00.000Z');
    expect(state).toEqual({
      version: 1,
      home: 'completed',
      workspace: 'pending',
      updatedAt: '2026-12-14T00:00:00.000Z',
    });
    expect(shouldAutoStartOnboarding('home', storage)).toBe(false);
    expect(shouldAutoStartOnboarding('workspace', storage)).toBe(true);
  });

  it('skips only the specified phase while leaving the other phase untouched', () => {
    const storage = createMemoryStorage();
    const afterHomeSkip = skipOnboardingPhase('home', storage, () => '2026-12-14T01:00:00.000Z');
    expect(afterHomeSkip).toEqual({
      version: 1,
      home: 'skipped',
      workspace: 'pending',
      updatedAt: '2026-12-14T01:00:00.000Z',
    });
    expect(shouldAutoStartOnboarding('home', storage)).toBe(false);
    expect(shouldAutoStartOnboarding('workspace', storage)).toBe(true);

    const afterWorkspaceSkip = skipOnboardingPhase(
      'workspace',
      storage,
      () => '2026-12-14T02:00:00.000Z',
    );
    expect(afterWorkspaceSkip).toEqual({
      version: 1,
      home: 'skipped',
      workspace: 'skipped',
      updatedAt: '2026-12-14T02:00:00.000Z',
    });
    expect(shouldAutoStartOnboarding('workspace', storage)).toBe(false);
  });

  it('resets a single phase or both phases cleanly', () => {
    const storage = createMemoryStorage();
    saveOnboardingState(createCompletedOnboardingState('2026-12-14T00:00:00.000Z'), storage);

    const afterSingleReset = resetOnboardingPhase(
      'workspace',
      storage,
      () => '2026-12-14T03:00:00.000Z',
    );
    expect(afterSingleReset).toEqual({
      version: 1,
      home: 'completed',
      workspace: 'pending',
      updatedAt: '2026-12-14T03:00:00.000Z',
    });

    const afterFullReset = resetOnboardingPhase(undefined, storage, () => '2026-12-14T04:00:00.000Z');
    expect(afterFullReset).toEqual({
      version: 1,
      home: 'pending',
      workspace: 'pending',
      updatedAt: '2026-12-14T04:00:00.000Z',
    });
  });
});
