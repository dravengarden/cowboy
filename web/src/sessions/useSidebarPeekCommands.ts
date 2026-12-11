import { useContext, useEffect } from "react";
import { DesktopCommandContext } from "../desktop/commands/commandRegistryStore";
import type { DesktopCommand } from "../desktop/commands/desktopCommandHelpers";
import {
  hasContextDockAction,
  restoreContextDockFocus,
} from "../ui/primitives/layerT/contextDockHosts";
import { tooltipStorm } from "../ui/primitives/layerT/tooltipStorm";
import { SIDEBAR_PEEK_KEY, SIDEBAR_PEEK_SEQUENCE, sidebarPeekMode } from "./sidebarPeek";

function focusedSidebarRow(): HTMLElement | null {
  const row = document.activeElement?.closest<HTMLElement>("[data-desktop-item]");
  if (
    !row ||
    !row.closest("[data-desktop-region='sessions.list']") ||
    row.closest("[data-move-picking='true'], [data-desktop-pinned='true'], [data-dragging='true']")
  )
    return null;
  return row;
}

/** Both the registered key and the pointer toggle pin Peek to the durable
 * keyboard cursor. Restore focus admission even after Layer T suppression. */
export function setSidebarPeek(row: HTMLElement, on: boolean): void {
  row.focus({ preventScroll: true });
  restoreContextDockFocus(tooltipStorm, row);
  sidebarPeekMode.set(on);
}

export function toggleSidebarPeek(
  row: HTMLElement,
  pressed = sidebarPeekMode.get() && row.contains(document.activeElement),
): void {
  // A hover-only toggle is unpressed, even if another cursor owns the
  // sticky card. Clicking it transfers Peek rather than turning it off.
  setSidebarPeek(row, !pressed);
}

export const sidebarPeekCommand: DesktopCommand = {
  id: "sessions.peek",
  title: "Peek details",
  description: "Follow the Sessions cursor with details; Esc closes peek",
  group: "Session",
  regions: ["sessions.list"],
  contextual: true,
  vimSequence: SIDEBAR_PEEK_SEQUENCE,
  when: () => {
    const row = focusedSidebarRow();
    return !!row && hasContextDockAction(row, SIDEBAR_PEEK_KEY);
  },
  run: () => {
    const row = focusedSidebarRow();
    if (row) toggleSidebarPeek(row);
  },
};

/** Escape is a list-mode unwind, before the hub's global Escape commands
 * (e.g. Attention Peek). Do not register a competing direct shortcut. */
export function closeFocusedSidebarPeek(): boolean {
  if (!sidebarPeekMode.get()) return false;
  const row = focusedSidebarRow();
  if (!row) return false;
  setSidebarPeek(row, false);
  return true;
}

/** One registration per list, not per row. Standalone SessionList fixtures
 * without a Desktop command host keep their local list navigation. */
export function useSidebarPeekCommands(desktop: boolean): void {
  const registry = useContext(DesktopCommandContext);
  useEffect(() => {
    if (!desktop || !registry) return;
    return registry.register(sidebarPeekCommand);
  }, [desktop, registry]);
}
