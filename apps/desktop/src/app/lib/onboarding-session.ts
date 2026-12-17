import type { OnboardingPhase } from './onboarding-state';

export interface ActiveOnboardingSession {
  phase: OnboardingPhase;
  scopeKey: string;
  stepIndex: number;
}

let activeSession: ActiveOnboardingSession | null = null;

export function getActiveOnboardingSession(
  phase: OnboardingPhase,
  scopeKey: string,
): ActiveOnboardingSession | null {
  if (!activeSession) return null;
  if (activeSession.phase !== phase || activeSession.scopeKey !== scopeKey) return null;
  return activeSession;
}

export function setActiveOnboardingSession(session: ActiveOnboardingSession): void {
  activeSession = { ...session };
}

export function clearActiveOnboardingSession(phase?: OnboardingPhase): void {
  if (!phase || activeSession?.phase === phase) {
    activeSession = null;
  }
}
