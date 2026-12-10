import { createContext } from "react";
import type { backgroundCounts } from "./backgroundWorkModel";

/** The transcript supplies its own projection to its floating controls. */
export const BackgroundWorkCountsContext = createContext<ReturnType<
  typeof backgroundCounts
> | null>(null);

/** Both nodes live under one TranscriptFrame; visibility is independent per reader. */
export const BackgroundWorkVisibleContext = createContext(false);
export const BackgroundWorkVisibilityReporter = createContext<((visible: boolean) => void) | null>(
  null,
);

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
    const row =
      dock.querySelector<HTMLElement>('[data-work-status="needs_you"]') ??
      dock.querySelector<HTMLElement>('[data-work-status="running"]') ??
      dock.querySelector<HTMLElement>("[data-background-work-row], [data-background-dock-summary]");
    if (row) {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else dock.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  });
  return true;
}
