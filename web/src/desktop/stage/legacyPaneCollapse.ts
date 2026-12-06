import { useCallback, useRef } from "react";
import type { DesktopPane } from "../DesktopWorkspaceController";
import {
  DESKTOP_COMPACT_WIDTH_QUERY,
  DESKTOP_PANES_EXPANDED,
  DESKTOP_SESSIONS_DRAWER_TOGGLE_EVENT,
  type DesktopCollapsedPanes,
  desktopCollapsedPanesStore,
  togglePaneCollapsed,
  toggleZoomPanes,
  useDesktopCollapsedPanes,
  withPaneCollapsed,
} from "../../desktopLayout";
export { useDesktopCollapsedPanes, type DesktopCollapsedPanes };
function afterLayout(action: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(action));
}

export function useDesktopPaneCollapseActions(
  focusedPaneRef: { readonly current: DesktopPane },
  resolveEntry: (pane: DesktopPane) => string,
  focusRegion: (region: string) => void,
) {
  const zoomRestoreRef = useRef<DesktopCollapsedPanes | null>(null);
  const togglePane = useCallback(
    (pane: DesktopPane): void => {
      if (pane === "sessions" && globalThis.matchMedia?.(DESKTOP_COMPACT_WIDTH_QUERY).matches) {
        globalThis.dispatchEvent(new CustomEvent(DESKTOP_SESSIONS_DRAWER_TOGGLE_EVENT));
        return;
      }
      zoomRestoreRef.current = null;
      const current = desktopCollapsedPanesStore.get();
      const next = togglePaneCollapsed(current, pane);
      desktopCollapsedPanesStore.set(next);
      if (!next[pane]) {
        afterLayout(() => focusRegion(resolveEntry(pane)));
        return;
      }
      const active = document.activeElement;
      const paneElement = document.querySelector(`[data-desktop-pane="${pane}"]`);
      const focusInside =
        focusedPaneRef.current === pane ||
        (active instanceof Node && paneElement?.contains(active) === true);
      const swapped = (["prompt", "conversation"] as const).find(
        (other) => other !== pane && current[other] && !next[other],
      );
      if (!focusInside && !swapped) return;
      const target: DesktopPane =
        swapped ?? (pane === "prompt" ? "conversation" : next.prompt ? "conversation" : "prompt");
      afterLayout(() => focusRegion(resolveEntry(target)));
    },
    [focusRegion, focusedPaneRef, resolveEntry],
  );
  const toggleZoom = useCallback(
    (sessionPage: boolean): void => {
      const compact = globalThis.matchMedia?.(DESKTOP_COMPACT_WIDTH_QUERY).matches ?? false;
      const result = toggleZoomPanes(
        desktopCollapsedPanesStore.get(),
        zoomRestoreRef.current,
        focusedPaneRef.current,
        sessionPage,
        compact,
      );
      zoomRestoreRef.current = result.saved;
      desktopCollapsedPanesStore.set(result.next);
      if (focusedPaneRef.current !== result.target) {
        afterLayout(() => focusRegion(resolveEntry(result.target)));
      }
    },
    [focusRegion, focusedPaneRef, resolveEntry],
  );
  const expandAllPanes = useCallback((): void => {
    zoomRestoreRef.current = null;
    desktopCollapsedPanesStore.set(DESKTOP_PANES_EXPANDED);
  }, []);
  return { togglePane, toggleZoom, expandAllPanes };
}

/** Expand an existing legacy pane before resolving its visible region. */
export function restoreLegacyCollapsedPane(pane: DesktopPane | null): boolean {
  if (!pane) return false;
  if (pane === "sessions" && globalThis.matchMedia?.(DESKTOP_COMPACT_WIDTH_QUERY).matches)
    return false;
  if (pane === "sessions" && document.querySelector("[data-desktop-region='sessions.rail']"))
    return false;
  const current = desktopCollapsedPanesStore.get();
  if (!current[pane]) return false;
  desktopCollapsedPanesStore.set(withPaneCollapsed(current, pane, false));
  return true;
}
