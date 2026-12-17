import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearActiveOnboardingSession,
  getActiveOnboardingSession,
  setActiveOnboardingSession,
} from '../lib/onboarding-session';
import {
  createCompletedOnboardingState,
  loadOnboardingState,
  saveOnboardingState,
} from '../lib/onboarding-state';
import type { OnboardingStep } from '../lib/onboarding-steps';
import { useOnboardingTour } from './useOnboardingTour';

const STEPS: readonly OnboardingStep[] = [
  {
    id: 'step-1',
    title: '步骤一',
    description: '第一步说明',
    targetId: null,
  },
  {
    id: 'step-2',
    title: '步骤二',
    description: '第二步说明',
    targetId: 'primary-anchor',
    fallbackTargetId: 'fallback-anchor',
    placement: 'bottom',
  },
];

beforeEach(() => {
  localStorage.clear();
  clearActiveOnboardingSession();
  document.body.innerHTML = '';
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('useOnboardingTour', () => {
  it('auto-starts once when enabled becomes true on first launch', () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useOnboardingTour({ phase: 'home', steps: STEPS, enabled }),
      { initialProps: { enabled: false } },
    );

    expect(result.current.isOpen).toBe(false);

    rerender({ enabled: true });
    expect(result.current.isOpen).toBe(true);
    expect(result.current.stepIndex).toBe(0);
    expect(result.current.currentStep?.id).toBe('step-1');

    act(() => result.current.skip());
    expect(result.current.isOpen).toBe(false);
    expect(loadOnboardingState().home).toBe('skipped');
    expect(loadOnboardingState().workspace).toBe('pending');

    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(result.current.isOpen).toBe(false);
  });

  it('does not auto-start when the phase is already completed, and supports manual replay', () => {
    saveOnboardingState(createCompletedOnboardingState());
    const { result } = renderHook(() =>
      useOnboardingTour({ phase: 'home', steps: STEPS, enabled: true }),
    );

    expect(result.current.isOpen).toBe(false);

    act(() => result.current.replay());
    expect(result.current.isOpen).toBe(true);
    expect(result.current.stepIndex).toBe(0);

    act(() => result.current.next());
    expect(result.current.stepIndex).toBe(1);

    act(() => result.current.prev());
    expect(result.current.stepIndex).toBe(0);

    act(() => result.current.next());
    act(() => result.current.next());
    expect(result.current.isOpen).toBe(false);
    expect(loadOnboardingState().home).toBe('completed');
  });

  it('falls back to fallbackTargetId when primary target has zero size or is absent', () => {
    const fallback = document.createElement('button');
    fallback.setAttribute('data-onboarding', 'fallback-anchor');
    vi.spyOn(fallback, 'getBoundingClientRect').mockReturnValue({
      top: 20,
      left: 40,
      width: 120,
      height: 36,
      right: 160,
      bottom: 56,
      x: 40,
      y: 20,
      toJSON: () => ({}),
    });
    document.body.appendChild(fallback);

    const { result } = renderHook(() =>
      useOnboardingTour({ phase: 'workspace', steps: STEPS, enabled: true }),
    );

    act(() => result.current.next());
    expect(result.current.targetRect).toEqual({
      top: 20,
      left: 40,
      width: 120,
      height: 36,
    });
  });

  it('cleans up resize/scroll listeners and ResizeObserver on unmount', () => {
    const target = document.createElement('button');
    target.setAttribute('data-onboarding', 'primary-anchor');
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
      top: 10,
      left: 20,
      width: 100,
      height: 30,
      right: 120,
      bottom: 40,
      x: 20,
      y: 10,
      toJSON: () => ({}),
    });
    document.body.appendChild(target);

    const disconnect = vi.fn();
    const observe = vi.fn();
    class FakeResizeObserver {
      observe = observe;
      disconnect = disconnect;
      unobserve = vi.fn();
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const { result, unmount } = renderHook(() =>
      useOnboardingTour({ phase: 'home', steps: STEPS, enabled: true }),
    );
    act(() => result.current.next());
    expect(observe).toHaveBeenCalledWith(target);

    unmount();
    expect(disconnect).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('scroll', expect.any(Function), { capture: true });
    vi.unstubAllGlobals();
  });

  it('hands off active sessions across sibling routes and resumes when autoStart is false', () => {
    const onStepEnterA = vi.fn((step: OnboardingStep) => step.id === 'step-2');
    const first = renderHook(() =>
      useOnboardingTour({
        phase: 'workspace',
        steps: STEPS,
        enabled: true,
        scopeKey: 'proj-1',
        onStepEnter: onStepEnterA,
      }),
    );

    expect(first.result.current.isOpen).toBe(true);
    expect(first.result.current.stepIndex).toBe(0);
    expect(onStepEnterA).toHaveBeenCalledWith(STEPS[0], 0);

    act(() => first.result.current.next());
    // Handoff returned true: route A closes locally while keeping session at step 1 for route B.
    expect(first.result.current.isOpen).toBe(false);
    expect(getActiveOnboardingSession('workspace', 'proj-1')).toEqual({
      phase: 'workspace',
      scopeKey: 'proj-1',
      stepIndex: 1,
    });
    first.unmount();

    const onStepEnterB = vi.fn(() => false);
    const second = renderHook(() =>
      useOnboardingTour({
        phase: 'workspace',
        steps: STEPS,
        enabled: true,
        autoStart: false,
        scopeKey: 'proj-1',
        onStepEnter: onStepEnterB,
      }),
    );

    expect(second.result.current.isOpen).toBe(true);
    expect(second.result.current.stepIndex).toBe(1);
    expect(onStepEnterB).toHaveBeenCalledWith(STEPS[1], 1);

    act(() => second.result.current.complete());
    expect(getActiveOnboardingSession('workspace', 'proj-1')).toBeNull();
  });

  it('does not auto-start on secondary routes when autoStart is false and no session exists', () => {
    const { result } = renderHook(() =>
      useOnboardingTour({
        phase: 'workspace',
        steps: STEPS,
        enabled: true,
        autoStart: false,
        scopeKey: 'proj-2',
      }),
    );
    expect(result.current.isOpen).toBe(false);

    setActiveOnboardingSession({ phase: 'workspace', scopeKey: 'other-proj', stepIndex: 1 });
    const other = renderHook(() =>
      useOnboardingTour({
        phase: 'workspace',
        steps: STEPS,
        enabled: true,
        autoStart: false,
        scopeKey: 'proj-2',
      }),
    );
    expect(other.result.current.isOpen).toBe(false);
  });

  it('pauses visibility while enabled becomes false and resumes at the same step', () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useOnboardingTour({ phase: 'home', steps: STEPS, enabled }),
      { initialProps: { enabled: true } },
    );

    expect(result.current.isOpen).toBe(true);
    act(() => result.current.next());
    expect(result.current.stepIndex).toBe(1);

    rerender({ enabled: false });
    expect(result.current.isOpen).toBe(false);
    expect(result.current.currentStep).toBeNull();

    rerender({ enabled: true });
    expect(result.current.isOpen).toBe(true);
    expect(result.current.stepIndex).toBe(1);
  });

  it('re-evaluates active sessions when scopeKey changes without unmounting', () => {
    saveOnboardingState(createCompletedOnboardingState());
    const { result, rerender } = renderHook(
      ({ scopeKey }) =>
        useOnboardingTour({
          phase: 'workspace',
          steps: STEPS,
          enabled: true,
          autoStart: false,
          scopeKey,
        }),
      { initialProps: { scopeKey: 'proj-a' } },
    );

    expect(result.current.isOpen).toBe(false);

    setActiveOnboardingSession({ phase: 'workspace', scopeKey: 'proj-b', stepIndex: 1 });
    rerender({ scopeKey: 'proj-b' });
    expect(result.current.isOpen).toBe(true);
    expect(result.current.stepIndex).toBe(1);
  });
});
