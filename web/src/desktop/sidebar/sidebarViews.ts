export const SIDEBAR_VIEWS = [
  { id: "workspace", title: "Workspaces" },
  { id: "automations", title: "Automations" },
  { id: "trash", title: "Trash" },
] as const;

export type SidebarView = (typeof SIDEBAR_VIEWS)[number]["id"];

export function sidebarViewForDigit(digit: string): SidebarView | undefined {
  return /^[1-3]$/.test(digit) ? SIDEBAR_VIEWS[Number(digit) - 1]?.id : undefined;
}

/** Host integration: keep the state in the Desktop shell, not the shared
 * mobile SessionList. The command host calls the same view setter as the menu. */
export const NAVIGATOR_VIEW_PATHS = {
  workspace: "S1",
  automations: "S2",
  trash: "S3",
} as const satisfies Record<SidebarView, string>;
