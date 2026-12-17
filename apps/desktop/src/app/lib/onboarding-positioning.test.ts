import { describe, expect, it } from 'vitest';
import { computePopoverPosition, computeSpotlightRect } from './onboarding-positioning';

describe('onboarding-positioning', () => {
  const viewport = { width: 1440, height: 900 };
  const popover = { width: 360, height: 200 };

  it('pads spotlight rects and clamps them within the viewport', () => {
    expect(
      computeSpotlightRect({ top: 0, left: 2, width: 100, height: 40 }, viewport, 8),
    ).toEqual({
      top: 4,
      left: 4,
      width: 106,
      height: 44,
    });
  });

  it('centers popover when there is no spotlight target', () => {
    expect(computePopoverPosition(null, popover, viewport, 'bottom')).toEqual({
      top: 350,
      left: 540,
      placement: 'center',
    });
  });

  it('places popover on preferred side when space is available and clamps horizontally', () => {
    const topRightTarget = { top: 16, left: 1300, width: 110, height: 36 };
    const pos = computePopoverPosition(topRightTarget, popover, viewport, 'bottom');
    expect(pos.placement).toBe('bottom');
    expect(pos.top).toBe(66);
    expect(pos.left).toBe(1440 - 360 - 16);
  });

  it('flips from bottom to top when target is near the bottom edge', () => {
    const bottomTarget = { top: 820, left: 500, width: 200, height: 50 };
    const pos = computePopoverPosition(bottomTarget, popover, viewport, 'bottom');
    expect(pos.placement).toBe('top');
    expect(pos.top).toBe(820 - 200 - 14);
  });

  it('falls back to center when a large target leaves no room on any side', () => {
    const hugeStage = { top: 56, left: 8, width: 1420, height: 830 };
    const pos = computePopoverPosition(hugeStage, popover, viewport, 'right');
    expect(pos.placement).toBe('center');
    expect(pos.top).toBe(350);
    expect(pos.left).toBe(540);
  });

  it('keeps popover within bounds on narrow viewports', () => {
    const mobileViewport = { width: 390, height: 844 };
    const mobilePopover = { width: 358, height: 220 };
    const target = { top: 12, left: 280, width: 90, height: 32 };
    const pos = computePopoverPosition(target, mobilePopover, mobileViewport, 'left');
    expect(pos.left).toBeGreaterThanOrEqual(16);
    expect(pos.left + mobilePopover.width).toBeLessThanOrEqual(390 - 16);
    expect(pos.top).toBeGreaterThanOrEqual(16);
    expect(pos.top + mobilePopover.height).toBeLessThanOrEqual(844 - 16);
  });
});
