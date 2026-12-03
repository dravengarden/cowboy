import { rememberAuthStatus } from "./auth/authStatus";
import type { AuthStatus } from "./auth/authTypes";

// Only a live authenticated status response can grant this page's pilot.
let pilotUser: string | null = null;
const listeners = new Set<() => void>();

export function subscribeFrontendPerformancePilot(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function frontendPerformancePilotUser(): string | null {
  return pilotUser;
}

export function disableFrontendPerformancePilot(): void {
  updatePilotUser(null);
}

function updatePilotUser(user: string | null): void {
  if (user === pilotUser) return;
  pilotUser = user;
  for (const listener of listeners) listener();
}

export function rememberLiveFrontendPerformancePolicy(status: AuthStatus | undefined): void {
  if (status) rememberAuthStatus(status);
  updatePilotUser(status?.frontend_performance_pilot === true ? status.me?.user_id ?? null : null);
}
