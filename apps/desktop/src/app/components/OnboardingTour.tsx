import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  computePopoverPosition,
  computeSpotlightRect,
  type Size,
} from '../lib/onboarding-positioning';
import type { OnboardingPhase } from '../lib/onboarding-state';
import type { OnboardingStep } from '../lib/onboarding-steps';
import { useOnboardingTour, type OnboardingTourController } from '../hooks/useOnboardingTour';
import './OnboardingTour.css';

interface OnboardingTourProps {
  tour: OnboardingTourController;
  finishLabel?: string;
}

export interface OnboardingTourHostProps {
  phase: OnboardingPhase;
  steps: readonly OnboardingStep[];
  enabled: boolean;
  replayToken?: number;
  autoStart?: boolean;
  scopeKey?: string;
  layoutKey?: string;
  onStepEnter?: (step: OnboardingStep, stepIndex: number) => boolean | void;
  onFinish?: () => void;
  finishLabel?: string;
}

const DEFAULT_POPOVER_SIZE: Size = { width: 396, height: 210 };
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function OnboardingTour({ tour, finishLabel = '完成' }: OnboardingTourProps) {
  const { isOpen, stepIndex, totalSteps, currentStep, targetRect, viewport, next, prev, skip } =
    tour;
  const maskId = useId();
  const titleId = useId();
  const descId = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [popoverSize, setPopoverSize] = useState<Size>(DEFAULT_POPOVER_SIZE);
  const [animateCard, setAnimateCard] = useState(false);

  useLayoutEffect(() => {
    if (!isOpen || !cardRef.current) return undefined;
    const element = cardRef.current;

    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width > 0 && height > 0) {
        setPopoverSize((prevSize) =>
          Math.abs(prevSize.width - width) < 1 && Math.abs(prevSize.height - height) < 1
            ? prevSize
            : { width, height },
        );
      }
    };

    updateSize();

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isOpen, currentStep?.id]);

  useEffect(() => {
    if (!isOpen) {
      setAnimateCard(false);
      return undefined;
    }
    if (typeof window.requestAnimationFrame !== 'function') {
      setAnimateCard(true);
      return undefined;
    }
    const rafId = window.requestAnimationFrame(() => setAnimateCard(true));
    return () => window.cancelAnimationFrame(rafId);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cardRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        skip();
        return;
      }

      if (event.key !== 'Tab' || !cardRef.current) return;
      const focusables = Array.from(
        cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        event.preventDefault();
        cardRef.current.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const outside = !active || !cardRef.current.contains(active);
      if (event.shiftKey) {
        if (outside || active === first || active === cardRef.current) {
          event.preventDefault();
          last.focus();
        }
      } else if (outside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous && document.contains(previous)) {
        previous.focus();
      }
    };
  }, [isOpen, skip]);

  if (!isOpen || !currentStep || typeof document === 'undefined') return null;

  const spotlightRect = targetRect ? computeSpotlightRect(targetRect, viewport, 8) : null;
  const position = computePopoverPosition(
    spotlightRect,
    popoverSize,
    viewport,
    currentStep.placement ?? 'auto',
  );
  const cardLeft = Math.round(position.left);
  const cardTop = Math.round(position.top);
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === totalSteps - 1;

  return createPortal(
    <div className="ollaic-onboarding-layer" data-onboarding-step={currentStep.id}>
      <svg
        className="ollaic-onboarding-scrim"
        aria-hidden="true"
        width={viewport.width}
        height={viewport.height}
      >
        <defs>
          <mask id={maskId}>
            <rect width="100%" height="100%" fill="white" />
            {spotlightRect && (
              <rect
                x={spotlightRect.left}
                y={spotlightRect.top}
                width={spotlightRect.width}
                height={spotlightRect.height}
                rx={12}
                ry={12}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          className="ollaic-onboarding-scrim-fill"
          width="100%"
          height="100%"
          mask={`url(#${maskId})`}
        />
      </svg>

      {spotlightRect && (
        <div
          key={currentStep.id}
          className="ollaic-onboarding-ring"
          aria-hidden="true"
          style={{
            transform: `translate3d(${spotlightRect.left}px, ${spotlightRect.top}px, 0)`,
            width: spotlightRect.width,
            height: spotlightRect.height,
          }}
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className={`ollaic-onboarding-card ${animateCard ? 'is-animated' : ''}`}
        style={{
          transform: `translate3d(${cardLeft}px, ${cardTop}px, 0)`,
        }}
      >
        <div className="ollaic-onboarding-header">
          <h2 id={titleId} className="ollaic-onboarding-title">
            {currentStep.title}
          </h2>
          <button
            type="button"
            className="ollaic-onboarding-close"
            onClick={skip}
            aria-label="关闭引导"
            title="关闭引导"
          >
            <X className="size-4" />
          </button>
        </div>

        <p id={descId} className="ollaic-onboarding-desc">
          {currentStep.description}
        </p>

        <div className="ollaic-onboarding-footer">
          <div
            className="ollaic-onboarding-progress"
            aria-label={`第 ${stepIndex + 1} 步，共 ${totalSteps} 步`}
          >
            <span className="ollaic-onboarding-counter">
              {stepIndex + 1} / {totalSteps}
            </span>
            {totalSteps <= 5 ? (
              <span className="ollaic-onboarding-dots" aria-hidden="true">
                {Array.from({ length: totalSteps }, (_, index) => (
                  <span
                    key={index}
                    className={`ollaic-onboarding-dot ${index === stepIndex ? 'is-active' : ''}`}
                  />
                ))}
              </span>
            ) : (
              <span className="ollaic-onboarding-bar" aria-hidden="true">
                <span
                  className="ollaic-onboarding-bar-fill"
                  style={{ transform: `scaleX(${(stepIndex + 1) / totalSteps})` }}
                />
              </span>
            )}
          </div>

          <div className="ollaic-onboarding-actions">
            {!isLast && (
              <button
                type="button"
                className="ollaic-onboarding-btn ollaic-onboarding-btn--ghost"
                onClick={skip}
              >
                跳过
              </button>
            )}
            {!isFirst && (
              <button
                type="button"
                className="ollaic-onboarding-btn ollaic-onboarding-btn--secondary"
                onClick={prev}
              >
                上一步
              </button>
            )}
            <button
              type="button"
              className="ollaic-onboarding-btn ollaic-onboarding-btn--primary"
              onClick={next}
            >
              {isLast ? finishLabel : '下一步'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Isolates onboarding state updates so host pages do not re-render when stepping or measuring. */
export const OnboardingTourHost = memo(function OnboardingTourHost({
  phase,
  steps,
  enabled,
  replayToken = 0,
  autoStart = true,
  scopeKey,
  layoutKey,
  onStepEnter,
  onFinish,
  finishLabel,
}: OnboardingTourHostProps) {
  const tour = useOnboardingTour({
    phase,
    steps,
    enabled,
    replayToken,
    autoStart,
    scopeKey,
    layoutKey,
    onStepEnter,
    onFinish,
  });
  return <OnboardingTour tour={tour} finishLabel={finishLabel} />;
});
