import { rememberAuthStatus } from "./auth/authStatus";
import type { AuthStatus } from "./auth/authTypes";
import type { PerformanceSurface } from "./services/performanceMonitor";

export type PerformanceEngine = "blink" | "webkit" | "gecko" | "other";
export type PerformancePlatform = "ios" | "macos" | "web";

export function frontendPerformanceIdentity(userAgent: string, maxTouchPoints: number) {
  const ios = /iPad|iPhone|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  const platform: PerformancePlatform = ios ? "ios" : /Macintosh/.test(userAgent) ? "macos" : "web";
  const engine: PerformanceEngine = !ios && /\b(?:Chrome|Chromium|HeadlessChrome)\//.test(userAgent)
    ? "blink"
    : !ios && /\bFirefox\//.test(userAgent)
      ? "gecko"
      : /\bAppleWebKit\//.test(userAgent)
        ? "webkit"
        : "other";
  return { platform, engine };
}

export function frontendPerformanceAllowed(
  surface: PerformanceSurface,
  { platform, engine }: ReturnType<typeof frontendPerformanceIdentity>,
): boolean {
  return surface === "desktop" && engine === "blink" && platform !== "ios";
}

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
  updatePilotUser(status?.frontend_performance_scope === "desktop-blink" ? status.me?.user_id ?? null : null);
}
