import type { DesktopCommand } from "./desktopCommandHelpers";
import { type StageLeaderChord } from "./desktopKeyOwnership";
import {
  DESKTOP_LAYOUT_KEYS,
  DESKTOP_WORKSPACE_KEYS,
  desktopLeaderSequence,
} from "./workspaceShortcuts";
import { JUMPLIST_SHORTCUTS } from "../stage/jumplistStore";

type StageShortcut = Exclude<StageLeaderChord, "g" | "gp" | "wp" | "wl">;
type Action = Pick<DesktopCommand, "run" | "when" | "disabledReason">;

const STAGE_ACTIONS: Readonly<Record<StageShortcut, { path: string; title: string }>> = {
  wt: { path: DESKTOP_WORKSPACE_KEYS.promptTarget, title: "Prompt target" },
  wm: { path: DESKTOP_WORKSPACE_KEYS.paneSwap, title: "Swap pane" },
  wd: { path: DESKTOP_WORKSPACE_KEYS.paneDetach, title: "Detach pane surface" },
  wx: { path: DESKTOP_WORKSPACE_KEYS.paneClose, title: "Close pane" },
  wz: { path: DESKTOP_WORKSPACE_KEYS.toggleZoom, title: "Zoom pane" },
  wn: { path: DESKTOP_WORKSPACE_KEYS.paneNew, title: "New work tab" },
  wo: { path: DESKTOP_WORKSPACE_KEYS.panePlan, title: "Open Plan in work pane" },
  uz: { path: DESKTOP_WORKSPACE_KEYS.stageZen, title: "Stage Zen" },
  ut: { path: DESKTOP_WORKSPACE_KEYS.themePicker, title: "Theme picker" },
  wl1: { path: DESKTOP_LAYOUT_KEYS["1"], title: "Single pane" },
  wl2: { path: DESKTOP_LAYOUT_KEYS["1x2"], title: "Split left / right" },
  wl3: { path: DESKTOP_LAYOUT_KEYS["2x1"], title: "Split top / bottom" },
  wl4: { path: DESKTOP_LAYOUT_KEYS["1+2"], title: "Master + 2 stack" },
  wl5: { path: DESKTOP_LAYOUT_KEYS["2x2"], title: "Quad grid" },
};

/** Mount the real stage/theme actions via the existing command registry.
 * No window router, no dead shortcuts before a surface implements an action. */
export function buildStageShortcutCommands(
  actions: Partial<Record<StageShortcut, Action>>,
): DesktopCommand[] {
  return (Object.keys(STAGE_ACTIONS) as StageShortcut[]).flatMap((key) => {
    const action = actions[key];
    const { title, path } = STAGE_ACTIONS[key];
    if (!action) return [];
    return [
      {
        // Zoom takes over the existing workspace zoom command as stage mounts.
        id: key === "wz" ? "workspace.toggleZoom" : `stage.${key}`,
        title,
        group: key === "ut" ? "Settings" : "Workspace",
        sequence: desktopLeaderSequence(path),
        leaderAnywhere: true,
        ...action,
      },
    ];
  });
}

export type SidebarView = "workspace" | "automations" | "trash";
const VIEW_SLOTS = {
  workspace: DESKTOP_WORKSPACE_KEYS.sessionsWorkspace,
  automations: DESKTOP_WORKSPACE_KEYS.sessionsAutomations,
  trash: DESKTOP_WORKSPACE_KEYS.sessionsTrash,
} satisfies Record<SidebarView, string>;

export function buildSidebarViewCommands(
  actions: Partial<Record<SidebarView, Action>>,
): DesktopCommand[] {
  return (Object.keys(VIEW_SLOTS) as SidebarView[]).flatMap((view) => {
    const action = actions[view];
    if (!action) return [];
    return [
      {
        id: `sessions.view.${view}`,
        group: "Session",
        title: view[0]!.toUpperCase() + view.slice(1),
        sequence: desktopLeaderSequence(VIEW_SLOTS[view]),
        leaderAnywhere: true,
        ...action,
      },
    ];
  });
}

export function buildJumplistCommands(
  back: Action,
  forward: Action,
  mac?: boolean,
): DesktopCommand[] {
  const shortcuts = JUMPLIST_SHORTCUTS(mac);
  return [
    {
      id: "jumplist.back",
      title: "Jump back",
      group: "Session",
      shortcut: shortcuts.back,
      allowInEditor: true,
      ...back,
    },
    {
      id: "jumplist.forward",
      title: "Jump forward",
      group: "Session",
      shortcut: shortcuts.forward,
      allowInEditor: true,
      ...forward,
    },
  ];
}
