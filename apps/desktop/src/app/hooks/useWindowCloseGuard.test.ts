import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useWindowCloseGuard } from './useWindowCloseGuard';

type CloseHandler = (event: { preventDefault: () => void }) => void;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useWindowCloseGuard', () => {
  it('does not register a close listener when clean and unregisters as soon as dirty becomes false', async () => {
    const unlisten = vi.fn();
    const onCloseRequested = vi.fn().mockResolvedValue(unlisten);
    const destroy = vi.fn().mockResolvedValue(undefined);
    vi.mocked(getCurrentWindow).mockReturnValue({
      onCloseRequested,
      destroy,
    } as unknown as ReturnType<typeof getCurrentWindow>);

    const { rerender } = renderHook(
      ({ dirty }) => useWindowCloseGuard({ dirty, onConfirmClose: vi.fn() }),
      { initialProps: { dirty: false } },
    );
    expect(onCloseRequested).not.toHaveBeenCalled();

    rerender({ dirty: true });
    expect(onCloseRequested).toHaveBeenCalledTimes(1);
    await act(async () => {
      await Promise.resolve();
    });

    rerender({ dirty: false });
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it('disposes late-resolving listeners immediately if unmounted before setup finishes', async () => {
    const unlisten = vi.fn();
    let resolveListen!: (fn: () => void) => void;
    const onCloseRequested = vi.fn(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = resolve;
        }),
    );
    vi.mocked(getCurrentWindow).mockReturnValue({
      onCloseRequested,
      destroy: vi.fn(),
    } as unknown as ReturnType<typeof getCurrentWindow>);

    const { unmount } = renderHook(() =>
      useWindowCloseGuard({ dirty: true, onConfirmClose: vi.fn() }),
    );
    unmount();
    expect(unlisten).not.toHaveBeenCalled();

    await act(async () => {
      resolveListen(unlisten);
      await Promise.resolve();
    });
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it('unregisters on pagehide so dev reload does not strand the close button', async () => {
    const unlisten = vi.fn();
    const onCloseRequested = vi.fn().mockResolvedValue(unlisten);
    vi.mocked(getCurrentWindow).mockReturnValue({
      onCloseRequested,
      destroy: vi.fn(),
    } as unknown as ReturnType<typeof getCurrentWindow>);

    renderHook(() => useWindowCloseGuard({ dirty: true, onConfirmClose: vi.fn() }));
    await act(async () => {
      await Promise.resolve();
    });

    window.dispatchEvent(new Event('pagehide'));
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it('prevents close when dirty and destroys the window after confirmation', async () => {
    const unlisten = vi.fn();
    let registeredHandler: CloseHandler | undefined;
    const onCloseRequested = vi.fn((handler: CloseHandler) => {
      registeredHandler = handler;
      return Promise.resolve(unlisten);
    });
    const destroy = vi.fn().mockResolvedValue(undefined);
    vi.mocked(getCurrentWindow).mockReturnValue({
      onCloseRequested,
      destroy,
    } as unknown as ReturnType<typeof getCurrentWindow>);

    let confirmDestroy: (() => void) | undefined;
    renderHook(() =>
      useWindowCloseGuard({
        dirty: true,
        onConfirmClose: (fn) => {
          confirmDestroy = fn;
        },
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });

    const preventDefault = vi.fn();
    registeredHandler?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(confirmDestroy).toBeTypeOf('function');

    confirmDestroy?.();
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
