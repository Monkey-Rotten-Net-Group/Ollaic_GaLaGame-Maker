import { useEffect, useRef } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';

export interface WindowCloseGuardOptions {
  dirty: boolean;
  onConfirmClose: (destroyWindow: () => void) => void;
}

/**
 * Intercepts Tauri native window close only while the editor has unsaved edits.
 *
 * Keeping the listener unregistered when clean lets the OS close the window
 * directly without a JS round-trip, and disposing on unmount / pagehide prevents
 * stale `tauri://close-requested` listeners from stranding the close button.
 */
export function useWindowCloseGuard({ dirty, onConfirmClose }: WindowCloseGuardOptions): void {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const onConfirmCloseRef = useRef(onConfirmClose);
  onConfirmCloseRef.current = onConfirmClose;

  useEffect(() => {
    if (!dirty) return undefined;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    let disposed = false;
    let unlisten: (() => void) | undefined;

    const disposeListener = () => {
      if (!unlisten) return;
      const fn = unlisten;
      unlisten = undefined;
      fn();
    };

    let appWindow: ReturnType<typeof getCurrentWindow> | null = null;
    try {
      appWindow = getCurrentWindow();
    } catch {
      appWindow = null;
    }

    if (appWindow && typeof appWindow.onCloseRequested === 'function') {
      const targetWindow = appWindow;
      void targetWindow
        .onCloseRequested((event) => {
          if (!dirtyRef.current) return;
          event.preventDefault();
          onConfirmCloseRef.current(() => {
            disposeListener();
            void targetWindow.destroy();
          });
        })
        .then((fn) => {
          if (disposed) {
            fn();
            return;
          }
          unlisten = fn;
        })
        .catch(() => {
          // Ignore outside Tauri runtime or when window handle is unavailable.
        });
    }

    window.addEventListener('pagehide', disposeListener);

    return () => {
      disposed = true;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', disposeListener);
      disposeListener();
    };
  }, [dirty]);
}
