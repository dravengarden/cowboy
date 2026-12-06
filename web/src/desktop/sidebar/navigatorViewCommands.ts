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
