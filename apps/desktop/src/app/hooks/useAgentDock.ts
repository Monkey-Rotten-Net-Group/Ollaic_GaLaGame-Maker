import { useCallback, useEffect, useState } from 'react';

/** localStorage key holding whether the author keeps the agent panel pinned open. */
export const AGENT_PIN_STORAGE_KEY = 'ollaic:agent-pinned';

/**
 * Below this width the workflow inspector stops being a side column and the
 * editor cannot afford two right-hand panels, so the agent and the inspector
 * take turns. It matches the inspector's own `(min-width: 1280px)` breakpoint.
 */
const SINGLE_SIDEBAR_QUERY = '(max-width: 1279px)';

export interface AgentDockInput {
  /** Whether another right-hand panel (node details, workflow inspector) is showing. */
  sidePanelOpen: boolean;
  /** Dismiss that panel so the agent can take the only sidebar. */
  onClaimSidebar?: () => void;
}

export interface AgentDock {
  /** Whether the author asked for the agent panel. */
  agentOpen: boolean;
  /** Whether the panel reopens on the next launch. */
  pinned: boolean;
  /** What the editor should actually render. */
  agentDockVisible: boolean;
  /** Increments each time the author opens the agent in a single-sidebar window. */
  claimSidebarToken: number;
  toggleAgent: () => void;
  openAgent: () => void;
  closeAgent: () => void;
  togglePinned: () => void;
}

function readPinned(): boolean {
  try {
    return localStorage.getItem(AGENT_PIN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writePinned(pinned: boolean): void {
  try {
    localStorage.setItem(AGENT_PIN_STORAGE_KEY, String(pinned));
  } catch (error) {
    console.warn('[agent] could not store the pinned state:', error);
  }
}

function readSingleSidebar(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(SINGLE_SIDEBAR_QUERY).matches;
}

/**
 * The agent panel is a drawer the author opens when they need it. A pin keeps
 * it open across launches; otherwise the editor gives the space back to the
 * script. In a narrow window it shares the single right sidebar with the node
 * details and the workflow inspector: the panel that is open shows alone, and
 * asking for the agent dismisses the other one.
 */
export function useAgentDock({ sidePanelOpen, onClaimSidebar }: AgentDockInput): AgentDock {
  const [pinned, setPinned] = useState(readPinned);
  const [agentOpen, setAgentOpen] = useState(readPinned);
  const [claimSidebarToken, setClaimSidebarToken] = useState(0);
  const [singleSidebar, setSingleSidebar] = useState(readSingleSidebar);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(SINGLE_SIDEBAR_QUERY);
    const update = () => setSingleSidebar(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const openAgent = useCallback(() => {
    setAgentOpen(true);
    if (singleSidebar) {
      setClaimSidebarToken((token) => token + 1);
      if (sidePanelOpen) onClaimSidebar?.();
    }
  }, [onClaimSidebar, sidePanelOpen, singleSidebar]);

  const toggleAgent = useCallback(() => {
    if (agentOpen) {
      setAgentOpen(false);
      return;
    }
    openAgent();
  }, [agentOpen, openAgent]);
  const closeAgent = useCallback(() => setAgentOpen(false), []);

  const togglePinned = useCallback(() => {
    const next = !pinned;
    setPinned(next);
    writePinned(next);
    if (next) setAgentOpen(true);
  }, [pinned]);

  return {
    agentOpen,
    pinned,
    agentDockVisible: agentOpen && !(singleSidebar && sidePanelOpen),
    claimSidebarToken,
    toggleAgent,
    openAgent,
    closeAgent,
    togglePinned,
  };
}
