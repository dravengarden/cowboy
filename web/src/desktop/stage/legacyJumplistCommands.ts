import { currentSessions } from "../../store";
import { draftRepository } from "../../documents/store";
import {
  currentDesktopVisitKey,
  desktopJumplist,
  recordDesktopVisitPosition,
  stepDesktopVisitJump,
} from "../sessionVisits";
import { resolveVisibleRegionElement, stagePaneId } from "../desktopFocusResolution";
import { buildJumplistCommands } from "../commands/stageShortcutCommands";
import type { DesktopCommand } from "../commands/desktopCommandHelpers";

/** Capture only at a navigation gesture, not on every scroll frame. */
export function captureLegacyJumpPosition(): void {
  const key = currentDesktopVisitKey();
  if (!key || typeof document === "undefined") return;
  const currentTab = document
    .querySelector("[data-desktop-tab][aria-selected='true']")
    ?.getAttribute("data-desktop-tab");
  if (currentTab && currentTab !== key) return;
  const region = resolveVisibleRegionElement("conversation.transcript");
  const scroller = region?.querySelector<HTMLElement>("[data-desktop-transcript-scroller]");
  recordDesktopVisitPosition(key, {
    sessionId: key.startsWith("draft:") ? null : key,
    paneId: stagePaneId(region) ?? null,
    itemId: key,
    scrollTop: scroller?.scrollTop ?? 0,
  });
}

function workspaceItemExists(key: string): boolean {
  if (key.startsWith("draft:")) {
    return draftRepository()
      .get()
      .entries.some(
        (draft) => draft.id === key.slice(6) && draft.kind === "document" && !draft.deleted,
      );
  }
  return currentSessions().some(
    (session) => session.id === key && !session.closing && session.trashed_at_ms === undefined,
  );
}

/** The legacy single-session shell uses the same history; later stage
 * bindings can restore richer pane/item locations without resetting it. */
export function legacyJumplistCommands(
  openItem: () => ((key: string) => void) | undefined,
): DesktopCommand[] {
  const jump = (dir: -1 | 1) => {
    const open = openItem();
    if (!open) return;
    captureLegacyJumpPosition();
    const destination = stepDesktopVisitJump(dir, workspaceItemExists);
    const key = destination?.sessionId ?? destination?.itemId;
    if (!destination || !key) return;
    open(key);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (currentDesktopVisitKey() !== key || destination.sessionId === null) return;
        const region = resolveVisibleRegionElement(
          "conversation.transcript",
          document,
          destination.paneId ?? undefined,
        );
        const scroller = region?.querySelector<HTMLElement>("[data-desktop-transcript-scroller]");
        if (scroller) scroller.scrollTop = destination.scrollTop;
      }),
    );
  };
  return buildJumplistCommands(
    { when: () => !!openItem() && desktopJumplist().get().back.length > 0, run: () => jump(-1) },
    { when: () => !!openItem() && desktopJumplist().get().forward.length > 0, run: () => jump(1) },
  );
}
