import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  clearActiveOnboardingSession,
  getActiveOnboardingSession,
  setActiveOnboardingSession,
} from '../lib/onboarding-session';
import {
  completeOnboardingPhase,
  shouldAutoStartOnboarding,
  skipOnboardingPhase,
  type OnboardingPhase,
} from '../lib/onboarding-state';
import type { OnboardingStep } from '../lib/onboarding-steps';
import type { Rect, Size } from '../lib/onboarding-positioning';

export interface UseOnboardingTourOptions {
  phase: OnboardingPhase;
  steps: readonly OnboardingStep[];
  enabled: boolean;
  replayToken?: number;
  /** Whether to auto-start when phase status is pending (default true). Set false on secondary routes that only resume active sessions. */
  autoStart?: boolean;
  /** Scopes cross-route active sessions (e.g., current projectId) so sibling routes resume seamlessly. */
  scopeKey?: string;
  /** Changes when the host switches views/panels so target coordinates re-measure before paint. */
  layoutKey?: string;
  /**
   * Called before a step becomes active. Return `true` when the host triggered a route
   * navigation that will unmount this page and resume the tour on the destination route.
   */
  onStepEnter?: (step: OnboardingStep, stepIndex: number) => boolean | void;
  /** Optional callback invoked after the user completes the final step. */
  onFinish?: () => void;
}

export interface OnboardingTourController {
  isOpen: boolean;
  stepIndex: number;
  totalSteps: number;
  currentStep: OnboardingStep | null;
  targetRect: Rect | null;
  viewport: Size;
  next: () => void;
  prev: () => void;
  skip: () => void;
  complete: () => void;
  replay: () => void;
}

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function readViewportSize(): Size {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return { width: window.innerWidth, height: window.innerHeight };
}

function rectsEqual(a: Rect | null, b: Rect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

function sizesEqual(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

function queryVisibleTarget(targetId: string): { element: HTMLElement; rect: Rect } | null {
  if (typeof document === 'undefined') return null;
  const element = document.querySelector<HTMLElement>(`[data-onboarding="${targetId}"]`);
  if (!element) return null;
  const domRect = element.getBoundingClientRect();
  if (domRect.width <= 0 || domRect.height <= 0) return null;
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') return null;
  return {
    element,
    rect: {
      top: Math.round(domRect.top),
      left: Math.round(domRect.left),
      width: Math.round(domRect.width),
      height: Math.round(domRect.height),
    },
  };
}

function resolveStepTarget(step: OnboardingStep | null): { element: HTMLElement; rect: Rect } | null {
  if (!step) return null;
  if (step.targetId) {
    const primary = queryVisibleTarget(step.targetId);
    if (primary) return primary;
  }
  if (step.fallbackTargetId) {
    return queryVisibleTarget(step.fallbackTargetId);
  }
  return null;
}

export function useOnboardingTour({
  phase,
  steps,
  enabled,
  replayToken = 0,
  autoStart = true,
  scopeKey = 'default',
  layoutKey = '',
  onStepEnter,
  onFinish,
}: UseOnboardingTourOptions): OnboardingTourController {
  const [isOpen, setIsOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState<Size>(() => readViewportSize());
  const lastEvaluatedScopeRef = useRef<string | null>(null);
  const lastReplayTokenRef = useRef(replayToken);
  const onStepEnterRef = useRef(onStepEnter);
  onStepEnterRef.current = onStepEnter;
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const effectiveOpen = isOpen && enabled;
  const safeIndex = steps.length > 0 ? Math.min(stepIndex, steps.length - 1) : 0;
  const currentStep = effectiveOpen && steps.length > 0 ? steps[safeIndex] : null;

  const activateStep = useCallback(
    (nextIndex: number) => {
      if (steps.length === 0) return;
      const bounded = Math.max(0, Math.min(nextIndex, steps.length - 1));
      const targetStep = steps[bounded];
      setActiveOnboardingSession({ phase, scopeKey, stepIndex: bounded });
      const navigatedAway = onStepEnterRef.current?.(targetStep, bounded) === true;
      if (navigatedAway) {
        setIsOpen(false);
        return;
      }
      setStepIndex(bounded);
      setIsOpen(true);
    },
    [phase, scopeKey, steps],
  );

  useEffect(() => {
    const scopeToken = `${phase}:${scopeKey}`;
    if (!enabled || lastEvaluatedScopeRef.current === scopeToken || steps.length === 0) return;
    lastEvaluatedScopeRef.current = scopeToken;

    const resumed = getActiveOnboardingSession(phase, scopeKey);
    if (resumed) {
      activateStep(resumed.stepIndex);
      return;
    }

    if (autoStart && shouldAutoStartOnboarding(phase)) {
      activateStep(0);
    }
  }, [activateStep, autoStart, enabled, phase, scopeKey, steps.length]);

  useEffect(() => {
    if (replayToken === lastReplayTokenRef.current) return;
    lastReplayTokenRef.current = replayToken;
    if (replayToken > 0 && steps.length > 0) {
      activateStep(0);
    }
  }, [activateStep, replayToken, steps.length]);

  useIsomorphicLayoutEffect(() => {
    if (!effectiveOpen || !currentStep) {
      setTargetRect((prevRect) => (prevRect === null ? prevRect : null));
      return undefined;
    }

    let rafId: number | null = null;
    let resolved = resolveStepTarget(currentStep);

    if (resolved && typeof resolved.element.scrollIntoView === 'function') {
      const vp = readViewportSize();
      const { top, left, width, height } = resolved.rect;
      if (top < 0 || top + height > vp.height || left < 0 || left + width > vp.width) {
        resolved.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        resolved = resolveStepTarget(currentStep);
      }
    }

    const commitMeasurement = (nextResolved: { element: HTMLElement; rect: Rect } | null) => {
      const nextViewport = readViewportSize();
      const nextRect = nextResolved ? nextResolved.rect : null;
      setViewport((prevViewport) =>
        sizesEqual(prevViewport, nextViewport) ? prevViewport : nextViewport,
      );
      setTargetRect((prevRect) => (rectsEqual(prevRect, nextRect) ? prevRect : nextRect));
    };

    const measure = () => {
      rafId = null;
      resolved = resolveStepTarget(currentStep);
      commitMeasurement(resolved);
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      if (typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(measure);
      } else {
        measure();
      }
    };

    commitMeasurement(resolved);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && resolved) {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(resolved.element);
    }

    window.addEventListener('resize', scheduleMeasure, { passive: true });
    window.addEventListener('scroll', scheduleMeasure, { capture: true, passive: true });

    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('scroll', scheduleMeasure, { capture: true });
    };
  }, [effectiveOpen, currentStep, layoutKey]);

  const complete = useCallback(() => {
    clearActiveOnboardingSession(phase);
    completeOnboardingPhase(phase);
    setIsOpen(false);
    onFinishRef.current?.();
  }, [phase]);

  const skip = useCallback(() => {
    clearActiveOnboardingSession(phase);
    skipOnboardingPhase(phase);
    setIsOpen(false);
  }, [phase]);

  const next = useCallback(() => {
    if (safeIndex + 1 >= steps.length) {
      complete();
      return;
    }
    activateStep(safeIndex + 1);
  }, [activateStep, complete, safeIndex, steps.length]);

  const prev = useCallback(() => {
    if (safeIndex <= 0) return;
    activateStep(safeIndex - 1);
  }, [activateStep, safeIndex]);

  const replay = useCallback(() => {
    if (steps.length === 0) return;
    activateStep(0);
  }, [activateStep, steps.length]);

  return {
    isOpen: effectiveOpen,
    stepIndex: safeIndex,
    totalSteps: steps.length,
    currentStep,
    targetRect,
    viewport,
    next,
    prev,
    skip,
    complete,
    replay,
  };
}
