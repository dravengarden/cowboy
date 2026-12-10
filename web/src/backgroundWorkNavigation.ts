import { openBackgroundTask } from "./backgroundTaskInspectorState";
export function revealBackgroundWork(
  sessionId?: string | null,
  scope: ParentNode = document,
): boolean {
  const selector = sessionId
    ? `[data-background-tasks-bar="${CSS.escape(sessionId)}"]`
    : "[data-background-line]";
  const visible = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0);
  const line = visible(scope) ?? visible(document);
  if (!line || line.contains(document.activeElement) || !line.getClientRects().length) return false;
  line.scrollIntoView({ block: "nearest", inline: "nearest" });
  line.querySelector<HTMLElement>("[data-background-line-chip]")?.focus({ preventScroll: true });
  return true;
}

export const OPEN_BACKGROUND_LINE_AGENTS = "cowboy:open-background-line-agents";

export function openBackgroundLineAgents(sessionId: string): void {
  const fallback = globalThis.dispatchEvent(
    new CustomEvent(OPEN_BACKGROUND_LINE_AGENTS, { cancelable: true, detail: { sessionId } }),
  );
  if (fallback) openBackgroundTask(sessionId, null, "bar");
}
