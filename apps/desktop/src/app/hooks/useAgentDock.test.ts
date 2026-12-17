import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_PIN_STORAGE_KEY, useAgentDock } from './useAgentDock';

function stubViewport(width: number) {
  const listeners = new Set<() => void>();
  const media = {
    matches: width < 1280,
    media: '(max-width: 1279px)',
    onchange: null,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    addListener: (listener: () => void) => listeners.add(listener),
    removeListener: (listener: () => void) => listeners.delete(listener),
    dispatchEvent: () => true,
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ ...media, media: query })),
  );
  return () => listeners.forEach((listener) => listener());
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useAgentDock', () => {
  it('stays closed until the author asks for it', () => {
    stubViewport(1440);
    const { result } = renderHook(() => useAgentDock({ sidePanelOpen: false }));
    expect(result.current.agentOpen).toBe(false);
    expect(result.current.agentDockVisible).toBe(false);
    expect(result.current.pinned).toBe(false);
  });

  it('reopens pinned on the next launch and remembers unpinning', () => {
    stubViewport(1440);
    localStorage.setItem(AGENT_PIN_STORAGE_KEY, 'true');

    const { result, unmount } = renderHook(() => useAgentDock({ sidePanelOpen: false }));
    expect(result.current.agentOpen).toBe(true);

    act(() => result.current.togglePinned());
    expect(result.current.pinned).toBe(false);
    expect(localStorage.getItem(AGENT_PIN_STORAGE_KEY)).toBe('false');
    unmount();

    const next = renderHook(() => useAgentDock({ sidePanelOpen: false }));
    expect(next.result.current.agentOpen).toBe(false);
  });

  it('opens the panel when the author pins it', () => {
    stubViewport(1440);
    const { result } = renderHook(() => useAgentDock({ sidePanelOpen: false }));
    act(() => result.current.togglePinned());
    expect(result.current.pinned).toBe(true);
    expect(result.current.agentOpen).toBe(true);
    expect(localStorage.getItem(AGENT_PIN_STORAGE_KEY)).toBe('true');
  });

  it('yields the only sidebar in a narrow window while a node panel is open', () => {
    stubViewport(1100);
    const { result, rerender } = renderHook(
      (input: { sidePanelOpen: boolean }) => useAgentDock(input),
      { initialProps: { sidePanelOpen: false } },
    );
    act(() => result.current.toggleAgent());
    expect(result.current.agentDockVisible).toBe(true);

    rerender({ sidePanelOpen: true });
    expect(result.current.agentDockVisible).toBe(false);
    expect(result.current.agentOpen).toBe(true);
  });

  it('dismisses the node panel when the agent claims the narrow sidebar', () => {
    stubViewport(1100);
    const onClaimSidebar = vi.fn();
    const { result, rerender } = renderHook(
      (input: { sidePanelOpen: boolean }) => useAgentDock({ ...input, onClaimSidebar }),
      { initialProps: { sidePanelOpen: true } },
    );

    act(() => result.current.toggleAgent());
    expect(onClaimSidebar).toHaveBeenCalledTimes(1);
    expect(result.current.claimSidebarToken).toBe(1);
    rerender({ sidePanelOpen: false });

    expect(result.current.agentDockVisible).toBe(true);
  });

  it('keeps both panels in a wide window', () => {
    stubViewport(1600);
    const { result, rerender } = renderHook(
      (input: { sidePanelOpen: boolean }) => useAgentDock(input),
      { initialProps: { sidePanelOpen: false } },
    );
    act(() => result.current.toggleAgent());
    rerender({ sidePanelOpen: true });

    expect(result.current.agentDockVisible).toBe(true);
    expect(result.current.claimSidebarToken).toBe(0);
  });

  it('opens idempotently and claims the narrow sidebar via openAgent', () => {
    stubViewport(1100);
    const onClaimSidebar = vi.fn();
    const { result, rerender } = renderHook(
      (input: { sidePanelOpen: boolean }) => useAgentDock({ ...input, onClaimSidebar }),
      { initialProps: { sidePanelOpen: true } },
    );

    act(() => result.current.openAgent());
    expect(result.current.agentOpen).toBe(true);
    expect(onClaimSidebar).toHaveBeenCalledTimes(1);
    expect(result.current.claimSidebarToken).toBe(1);
    rerender({ sidePanelOpen: false });
    expect(result.current.agentDockVisible).toBe(true);

    // Calling openAgent again keeps the dock open instead of closing it.
    act(() => result.current.openAgent());
    expect(result.current.agentOpen).toBe(true);
    expect(result.current.agentDockVisible).toBe(true);
  });
});
