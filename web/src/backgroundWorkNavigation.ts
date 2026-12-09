import { createContext } from "react";
import type { backgroundCounts } from "./backgroundWorkModel";

/** The transcript supplies its own projection to its floating controls. */
export const BackgroundWorkCountsContext = createContext<ReturnType<
  typeof backgroundCounts
> | null>(null);

export function revealBackgroundWork(
  sessionId?: string | null,
  scope: ParentNode = document,
): boolean {
  const selector = sessionId
    ? `[data-background-tasks-bar="${CSS.escape(sessionId)}"]`
    : "[data-background-work-dock]";
  const dock = scope.querySelector<HTMLElement>(selector);
  if (!dock) return false;
  dock.querySelector<HTMLElement>('[aria-label="Expand background work"]')?.click();
  requestAnimationFrame(() => {
    dock.scrollIntoView({ block: "end" });
    dock.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  });
  return true;
}
