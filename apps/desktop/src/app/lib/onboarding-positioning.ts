import type { TooltipPlacement } from './onboarding-steps';

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type ResolvedPlacement = 'center' | 'top' | 'bottom' | 'left' | 'right';

export interface PopoverPosition {
  top: number;
  left: number;
  placement: ResolvedPlacement;
}

const DEFAULT_VIEWPORT_MARGIN = 16;
const DEFAULT_POPOVER_GAP = 14;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

export function computeSpotlightRect(
  targetRect: Rect,
  viewport: Size,
  padding = 8,
): Rect {
  const left = clamp(targetRect.left - padding, 4, Math.max(4, viewport.width - 4));
  const top = clamp(targetRect.top - padding, 4, Math.max(4, viewport.height - 4));
  const right = clamp(
    targetRect.left + targetRect.width + padding,
    left,
    Math.max(left, viewport.width - 4),
  );
  const bottom = clamp(
    targetRect.top + targetRect.height + padding,
    top,
    Math.max(top, viewport.height - 4),
  );
  return {
    top,
    left,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function placementOrder(preferred: TooltipPlacement): readonly Exclude<ResolvedPlacement, 'center'>[] {
  switch (preferred) {
    case 'top':
      return ['top', 'bottom', 'right', 'left'];
    case 'left':
      return ['left', 'right', 'bottom', 'top'];
    case 'right':
      return ['right', 'left', 'bottom', 'top'];
    case 'bottom':
    case 'auto':
    default:
      return ['bottom', 'top', 'right', 'left'];
  }
}

function candidateCoordinates(
  placement: Exclude<ResolvedPlacement, 'center'>,
  spotlight: Rect,
  popover: Size,
  gap: number,
): { top: number; left: number } {
  const targetCenterX = spotlight.left + spotlight.width / 2;
  const targetCenterY = spotlight.top + spotlight.height / 2;

  switch (placement) {
    case 'bottom':
      return {
        top: spotlight.top + spotlight.height + gap,
        left: targetCenterX - popover.width / 2,
      };
    case 'top':
      return {
        top: spotlight.top - popover.height - gap,
        left: targetCenterX - popover.width / 2,
      };
    case 'right':
      return {
        top: targetCenterY - popover.height / 2,
        left: spotlight.left + spotlight.width + gap,
      };
    case 'left':
      return {
        top: targetCenterY - popover.height / 2,
        left: spotlight.left - popover.width - gap,
      };
  }
}

function fitsOnPreferredAxis(
  placement: Exclude<ResolvedPlacement, 'center'>,
  coords: { top: number; left: number },
  popover: Size,
  viewport: Size,
  margin: number,
): boolean {
  switch (placement) {
    case 'bottom':
      return coords.top + popover.height <= viewport.height - margin;
    case 'top':
      return coords.top >= margin;
    case 'right':
      return coords.left + popover.width <= viewport.width - margin;
    case 'left':
      return coords.left >= margin;
  }
}

export function computePopoverPosition(
  spotlight: Rect | null,
  popover: Size,
  viewport: Size,
  preferredPlacement: TooltipPlacement = 'auto',
  margin = DEFAULT_VIEWPORT_MARGIN,
  gap = DEFAULT_POPOVER_GAP,
): PopoverPosition {
  const maxLeft = Math.max(margin, viewport.width - popover.width - margin);
  const maxTop = Math.max(margin, viewport.height - popover.height - margin);

  if (!spotlight || spotlight.width <= 0 || spotlight.height <= 0) {
    return {
      top: clamp((viewport.height - popover.height) / 2, margin, maxTop),
      left: clamp((viewport.width - popover.width) / 2, margin, maxLeft),
      placement: 'center',
    };
  }

  for (const placement of placementOrder(preferredPlacement)) {
    const coords = candidateCoordinates(placement, spotlight, popover, gap);
    if (fitsOnPreferredAxis(placement, coords, popover, viewport, margin)) {
      return {
        top: clamp(coords.top, margin, maxTop),
        left: clamp(coords.left, margin, maxLeft),
        placement,
      };
    }
  }

  // When the spotlight fills most of the viewport (e.g., main stage), center cleanly inside viewport.
  return {
    top: clamp((viewport.height - popover.height) / 2, margin, maxTop),
    left: clamp((viewport.width - popover.width) / 2, margin, maxLeft),
    placement: 'center',
  };
}
