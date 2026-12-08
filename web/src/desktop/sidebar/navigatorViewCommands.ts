import type { DesktopCommand } from "../commands/desktopCommandHelpers";
import { desktopLeaderSequence } from "../commands/workspaceShortcuts";
import { NAVIGATOR_VIEW_PATHS, SIDEBAR_VIEWS, type SidebarView } from "./sidebarViews";

/** Replace the legacy inline-section focus commands in the shell command host.
 * These commands remain available even when a view has no rows. */
export function navigatorViewCommands(select: (view: SidebarView) => void): DesktopCommand[] {
  return SIDEBAR_VIEWS.map(({ id, title }) => ({
    id: `sessions.view.${id}`,
    title,
    group: "Session",
    sequence: desktopLeaderSequence(NAVIGATOR_VIEW_PATHS[id]),
    run: () => select(id),
  }));
}

/** The folded sidebar's chrome is mounted but hidden. Open its actual choice
 * control only after the reveal and its focus handoff have laid out the pane. */
export function openNavigatorViewMenu(visible: boolean, reveal: () => void): void {
  const open = () => {
    const button = document.querySelector<HTMLElement>(
      '[data-cockpit-navigator] [data-ui-choice-menu="Navigator"]',
    );
    if (button?.getClientRects().length) button.click();
  };
  if (visible) open();
  else {
    reveal();
    requestAnimationFrame(open);
  }
}
