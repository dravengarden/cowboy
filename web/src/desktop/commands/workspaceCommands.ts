import { revealBackgroundWork } from "../../backgroundWorkNavigation";
import type { MutableRefObject } from "react";
import { OPEN_BACKGROUND_TASKS_EVENT } from "../../backgroundTaskInspectorState";
import { activeTasksSessionId, sessionTasksAvailability } from "../../tasks/taskEvents";
import { desktopTasksShown } from "../review/desktopWorkView";
import type { useDesktopWorkspace } from "../DesktopWorkspaceController";
import {
  focusConversationCommand,
  TRANSCRIPT_HIDDEN_REASON,
  transcriptShown,
} from "../review/conversationViewCommands";
import { openUndoHistory } from "../../UndoHistorySheet";
import { undoNoticeYieldsToFocus } from "../../documents/DocumentNotifications";
import { legacyJumplistCommands } from "../stage/legacyJumplistCommands";
import type { DesktopRecentItem } from "../sessionVisits";
import { preferredDesktopSplitter, visibleDesktopSplitterIds } from "../desktopSplitterKeyboard";
import { retrySyncNow } from "../useDesktopStoreControllers";
import { DESKTOP_COMPACT_WIDTH_QUERY, isPaneZoomed } from "../../desktopLayout";
import type { DesktopCommand } from "./desktopCommandHelpers";
import type { DesktopLeaderState } from "./leaderContext";
import { dispatchStageLeader } from "./desktopKeyOwnership";
import { currentSessionJumpTargets } from "./sessionJump";
import {
  DESKTOP_SHORTCUTS,
  DESKTOP_WORKSPACE_KEYS,
  DESKTOP_WORKSPACE_PREFIX,
  desktopLeaderSequence,
} from "./workspaceShortcuts";

export interface CommandHostState {
  workspace: ReturnType<typeof useDesktopWorkspace>;
  draftOpen: boolean;
  moveFocusedPinnedDoc?: () => boolean;
  onNewSession: () => void;
  onOpenSettings: () => void;
  recent: readonly DesktopRecentItem[];
  onOpenRecent: ((key: string) => void) | undefined;
  onRenameSession: (() => void) | undefined;
  leader: DesktopLeaderState | null;
  openPalette: (scope?: "all" | "sessions") => void;
  openShortcuts: () => void;
  openRecentDialog: () => void;
  openRecent: (key: string) => void;
}

function sessionsListElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-desktop-region='sessions.list'] ul");
}

/** The Session page (Prompt and Conversation), as opposed to a Draft. */
function sessionWorkspaceMounted(): boolean {
  return document.querySelector("[data-desktop-pane='conversation']") !== null;
}

function sessionsListMounted(): boolean {
  return sessionsListElement() !== null;
}

/** Folder-wide Sessions actions run inside the list (docs/sessions-folders.md);
 *  the focused row, if any, is the subject. */
function dispatchSessionFolders(action: string): boolean {
  const list = sessionsListElement();
  // Only a Sessions row is the subject: Queue and Draft rows are list items
  // too, and without a row the list falls back to the open session.
  const row =
    document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>("[data-desktop-item]")
      : null;
  const focused = row && list?.contains(row) ? (row.dataset.desktopItem ?? null) : null;
  // The list cancels the event when it handled the action.
  return (
    list?.dispatchEvent(
      new CustomEvent("cowboy:desktop-folders", {
        cancelable: true,
        detail: { action, row: focused },
      }),
    ) === false
  );
}

function togglePendingRegion(
  workspace: ReturnType<typeof useDesktopWorkspace>,
  kind: "queued" | "draft",
): void {
  const region = `prompt.${kind}`;
  const toggle = document.querySelector<HTMLElement>(`[data-desktop-collapse-toggle='${kind}']`);
  if (!toggle) return;
  if (workspace.focusedRegion === region) {
    if (toggle.getAttribute("aria-expanded") === "true") toggle.click();
    requestAnimationFrame(() => workspace.focusRegion("prompt.composer"));
    return;
  }
  if (toggle.getAttribute("aria-expanded") === "false") toggle.click();
  requestAnimationFrame(() => workspace.focusRegion(region));
}

function clickFocusedItemAction(action: "default" | "edit"): void {
  const item =
    document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>("[data-desktop-item]")
      : null;
  item
    ?.querySelector<HTMLElement>(
      action === "default"
        ? "[data-desktop-item-action='default']"
        : "[data-desktop-item-action='edit'], button[aria-label='Edit']",
    )
    ?.click();
}

function availableUndoNoticeButton(): HTMLButtonElement | null {
  if (undoNoticeYieldsToFocus(globalThis.document?.activeElement)) return null;
  return (
    globalThis.document?.querySelector<HTMLButtonElement>(
      "[data-desktop-undo-notice] button:not(:disabled)",
    ) ?? null
  );
}

/** Native Undo has a workspace meaning only for the visible, actionable
 * Undo offer. The router still yields to editors, IME and exclusive layers. */
export const undoNoticeCommand: DesktopCommand = {
  id: "undo.notice",
  title: "Undo latest change",
  description: "Undo the active notification when focus is outside an editor",
  group: "Session",
  shortcut: DESKTOP_SHORTCUTS.undoNotice,
  when: () => availableUndoNoticeButton() !== null,
  run: () => availableUndoNoticeButton()?.click(),
};

function discoveryCommands(live: MutableRefObject<CommandHostState>): DesktopCommand[] {
  return [
    {
      id: "shortcuts.open",
      title: "Keyboard Shortcuts",
      description: "Vim navigation and commands for the current Desktop context",
      group: "Help",
      shortcut: DESKTOP_SHORTCUTS.shortcuts,
      allowInEditor: true,
      run: () => live.current.openShortcuts(),
    },
    {
      id: "commandPalette.open",
      title: "Open Command Palette",
      description: "Search sessions, drafts, commands and settings",
      group: "Open",
      shortcut: DESKTOP_SHORTCUTS.commands,
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.commandPalette),
      allowInEditor: true,
      run: () => live.current.openPalette("all"),
    },
    {
      id: "workspace.fuzzySearch",
      title: "Global Fuzzy Search",
      description: "Search sessions, drafts, commands and settings",
      group: "Open",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.switchSession),
      allowInEditor: true,
      run: () => live.current.openPalette("all"),
    },
    {
      id: "session.jumpVisible",
      title: "Jump to visible session",
      description: "Label the visible Sessions rows, then press a letter to open one",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsJump),
      leaderAnywhere: true,
      run: () => {
        if (
          live.current.leader &&
          sessionsListMounted() &&
          currentSessionJumpTargets().length > 0
        ) {
          live.current.leader.open("sessions");
        } else live.current.openPalette("sessions");
      },
    },
    {
      id: "session.fuzzy",
      title: "Find Session",
      group: "Session",
      run: () => live.current.openPalette("sessions"),
    },
    {
      id: "session.alternate",
      title: "Previous Session or Draft",
      description: "Alt-Tab: return to the item open before this one",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.alternateSession),
      when: () => live.current.recent.length > 0 && !!live.current.onOpenRecent,
      run: () => {
        const previous = live.current.recent[0];
        if (previous) live.current.openRecent(previous.key);
      },
    },
    {
      id: "session.recent",
      title: "Recent Sessions and Drafts…",
      description: "The jump list: 1–9 open a row, J/K and Enter choose",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.recentSessions),
      when: () => !!live.current.onOpenRecent,
      run: () => live.current.openRecentDialog(),
    },
    undoNoticeCommand,
    {
      id: "undo.history",
      title: "Undo history…",
      description: "Changes from the last 24 hours on this device; undo any that still can be",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.undoHistory),
      run: openUndoHistory,
    },
    {
      // A Draft's name is its title: `␣R` (document.title) goes there when a Draft is open.
      id: "item.rename",
      title: "Rename Session",
      description: "Rename the current Session",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.rename),
      surface: "session",
      when: () => !!live.current.onRenameSession,
      run: () => live.current.onRenameSession?.(),
    },
  ];
}

function sessionCommands(live: MutableRefObject<CommandHostState>): DesktopCommand[] {
  return [
    {
      id: "session.new",
      title: "New Session",
      description:
        "Create a session in the current directory: the Sessions cursor row's, or the open session's",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.newSession),
      run: () => {
        if (!dispatchSessionFolders("newSession")) live.current.onNewSession();
      },
    },
    {
      id: "session.folder.new",
      title: "New Session Folder",
      description: "Create a folder in the Sessions sidebar",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsNewFolder),
      when: sessionsListMounted,
      run: () => dispatchSessionFolders("newFolder"),
    },
    {
      id: "session.moveToFolder",
      title: "Move workspace item to Folder…",
      description: "File the focused session, Draft or pinned document into a folder",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsMove),
      when: sessionsListMounted,
      run: () => { if (!live.current.moveFocusedPinnedDoc?.()) dispatchSessionFolders("move"); },
    },
    {
      id: "session.folders.organize",
      title: "Organize Sessions by Project",
      description: "One folder per project; its sessions file themselves",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsOrganize),
      when: sessionsListMounted,
      run: () => dispatchSessionFolders("organize"),
    },
    {
      id: "session.folders.fold",
      title: "Fold Sessions",
      description:
        "The fold button: focus the current session's folder path, expand every folder, or scroll back to the current row",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsFold),
      when: () => sessionsListElement()?.dataset.desktopFoldAction !== undefined,
      run: () => dispatchSessionFolders("fold"),
    },
    {
      id: "session.folders.collapseAll",
      title: "Collapse All Session Folders",
      group: "Session",
      when: sessionsListMounted,
      run: () => dispatchSessionFolders("collapseAll"),
    },
    {
      id: "session.folders.expandAll",
      title: "Expand All Session Folders",
      group: "Session",
      when: sessionsListMounted,
      run: () => dispatchSessionFolders("expandAll"),
    },
    {
      id: "session.reveal",
      title: "Reveal Current Session",
      description: "Expand its folders and focus its row",
      group: "Session",
      when: sessionsListMounted,
      run: () => dispatchSessionFolders("reveal"),
    },
    {
      id: "sync.retry",
      title: "Reconnect Now",
      description: "Retry the Matrix server connection without waiting",
      group: "Connection",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.reconnect),
      // Offered exactly while a Retry control is on screen.
      when: () => document.querySelector("[data-desktop-sync-retry]") !== null,
      run: retrySyncNow,
    },
    {
      id: "update.reload",
      title: "Reload into the New Version",
      description:
        "Press the update bar's action: Reload a ready version, Retry or Cancel its download",
      group: "Connection",
      // The browser's own Reload key, claimed only while the update bar offers
      // an action; otherwise the chord stays Chrome's (chromeShortcutPolicy).
      shortcut: "Mod+R",
      allowInEditor: true,
      when: () => document.querySelector("[data-update-action]") !== null,
      run: () => {
        document.querySelector<HTMLElement>("[data-update-action]")?.click();
      },
    },
    {
      id: "stage.ut",
      title: "Theme and appearance",
      description: "Choose an appearance theme",
      group: "Settings",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.themePicker),
      run: () => {
        if (!dispatchStageLeader("ut")) live.current.onOpenSettings();
      },
    },
    {
      id: "settings.open",
      title: "Open Settings",
      group: "Settings",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.settings),
      run: () => live.current.onOpenSettings(),
    },
  ];
}

/** The legacy list still draws Triggers and Trash inline. Keep their
 * actual focus/navigation paths until the dedicated v4 views mount. */
function legacySessionViewCommands(live: MutableRefObject<CommandHostState>): DesktopCommand[] {
  const result: DesktopCommand[] = [
    {
      id: "sessions.view.workspace",
      title: "Workspace Sessions",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsWorkspace),
      run: () => live.current.workspace.focusPane("sessions"),
    },
  ];
  for (const [view, title, path, selector] of [
    [
      "automations",
      "Automations",
      DESKTOP_WORKSPACE_KEYS.sessionsAutomations,
      "[data-session-triggers-root]",
    ],
    ["trash", "Trash", DESKTOP_WORKSPACE_KEYS.sessionsTrash, "[data-session-trash-root]"],
  ] as const) {
    result.push({
      id: `sessions.view.${view}`,
      title,
      group: "Session",
      sequence: desktopLeaderSequence(path),
      when: () => document.querySelector(selector) !== null,
      run: () => {
        live.current.workspace.focusPane("sessions");
        requestAnimationFrame(() => {
          const row = document.querySelector<HTMLElement>(selector);
          if (!row) return;
          if (row.getAttribute("aria-expanded") === "false") row.click();
          row.focus({ preventScroll: true });
          row.scrollIntoView({ block: "nearest" });
        });
      },
    });
  }
  return result;
}

function workspaceCommands(live: MutableRefObject<CommandHostState>): DesktopCommand[] {
  return [
    {
      id: "workspace.focusTopbar",
      title: "Focus Top Bar",
      description: "Move keyboard focus to session controls and usage",
      group: "Workspace",
      sequence: [
        DESKTOP_WORKSPACE_PREFIX,
        DESKTOP_WORKSPACE_KEYS.focusTopbar,
        DESKTOP_WORKSPACE_KEYS.focusTopbar,
      ],
      when: () => document.querySelector("[data-desktop-region='topbar.controls']") !== null,
      run: () => live.current.workspace.focusRegion("topbar.controls"),
    },
    ...legacySessionViewCommands(live),
    {
      id: "workspace.focusSessions",
      title: "Focus Sessions",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusSessions),
      run: () => live.current.workspace.focusPane("sessions"),
    },
    {
      id: "workspace.focusPrompt",
      title: live.current.draftOpen ? "Focus Draft" : "Focus Message the Agent",
      description: "Return to the editor without changing its Vim mode or caret",
      group: "Workspace",
      run: () => live.current.workspace.focusRegion("prompt.composer"),
    },
    focusConversationCommand(
      (pane) => live.current.workspace.focusPane(pane),
      sessionWorkspaceMounted,
    ),
    {
      id: "workspace.enterResize",
      title: "Select Layout Resize Bar",
      description: "Enter Resize mode on the nearest vertical split, then H/L to move it",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.resize),
      run: () => {
        if (live.current.workspace.selectedSplitter !== null) {
          live.current.workspace.setSelectedSplitter(null);
          if (live.current.workspace.focusedRegion) {
            requestAnimationFrame(() =>
              live.current.workspace.focusRegion(live.current.workspace.focusedRegion as string),
            );
          }
          return;
        }
        const splitter = preferredDesktopSplitter(
          visibleDesktopSplitterIds(),
          live.current.workspace.focusedPane,
        );
        if (splitter) {
          live.current.workspace.setSelectedSplitter(splitter);
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(`[data-desktop-splitter="${CSS.escape(splitter)}"]`)
              ?.focus({ preventScroll: true }),
          );
        }
      },
    },
    {
      id: "workspace.cycleRegion",
      title: "Cycle Workspace Region",
      description: "Move focus to the next visible Desktop region",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.cycleRegion),
      run: () => live.current.workspace.cycleRegion(),
    },
    ...panePresentationCommands(live),
  ];
}

function panePresentationCommands(live: MutableRefObject<CommandHostState>): DesktopCommand[] {
  return [
    {
      id: "workspace.toggleSessions",
      title: live.current.workspace.collapsedPanes.sessions
        ? "Expand Sessions"
        : "Collapse Sessions",
      description: "Show or hide the Sessions sidebar",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.toggleSessions),
      run: () => live.current.workspace.togglePane("sessions"),
    },
    {
      id: "workspace.togglePrompt",
      title: live.current.workspace.collapsedPanes.prompt ? "Expand Prompt" : "Collapse Prompt",
      description: "Show or hide the Prompt column; Conversation takes its width",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.togglePrompt),
      when: sessionWorkspaceMounted,
      run: () => live.current.workspace.togglePane("prompt"),
    },
    {
      id: "workspace.toggleConversation",
      title: live.current.workspace.collapsedPanes.conversation
        ? "Expand Conversation"
        : "Collapse Conversation",
      description: "Show or hide the Conversation; Prompt takes its width",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.toggleConversation),
      when: sessionWorkspaceMounted,
      run: () => live.current.workspace.togglePane("conversation"),
    },
    {
      id: "workspace.toggleZoom",
      title: isPaneZoomed(
        live.current.workspace.collapsedPanes,
        !live.current.draftOpen,
        globalThis.matchMedia?.(DESKTOP_COMPACT_WIDTH_QUERY).matches ?? false,
      )
        ? "Restore Panes"
        : "Zoom Focused Pane",
      description: "Focus the current work pane across the full window, or press again to restore",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.toggleZoom),
      when: () =>
        sessionWorkspaceMounted() ||
        !(globalThis.matchMedia?.(DESKTOP_COMPACT_WIDTH_QUERY).matches ?? false),
      disabledReason: "Only one pane is shown at this width",
      run: () => {
        if (!dispatchStageLeader("wz"))
          live.current.workspace.toggleZoom(sessionWorkspaceMounted());
      },
    },
    {
      id: "workspace.expandAllPanes",
      title: "Expand All Panes",
      description: "Restore Sessions, Prompt and Conversation",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.expandAllPanes),
      when: () =>
        live.current.workspace.collapsedPanes.sessions ||
        live.current.workspace.collapsedPanes.prompt ||
        live.current.workspace.collapsedPanes.conversation,
      disabledReason: "Every pane is already expanded",
      run: () => live.current.workspace.expandAllPanes(),
    },
  ];
}

function promptCommands(live: MutableRefObject<CommandHostState>): DesktopCommand[] {
  return [
    {
      id: "prompt.focusPlan",
      title: "Open or Close Plan",
      description: "Open and focus the current task plan, or close it when Plan already owns focus",
      group: "Prompt",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusPlan),
      when: () => document.querySelector("[data-desktop-region='prompt.plan']") !== null,
      disabledReason: "The agent has not published a plan",
      // The prefix continuation is stable even while Plan is absent.
      consumeWhenDisabled: true,
      run: () => {
        const toggle = document.querySelector<HTMLElement>(
          "[data-desktop-region='prompt.plan'] button[aria-label='Expand plan'], [data-desktop-region='prompt.plan'] button[aria-label='Collapse plan']",
        );
        if (live.current.workspace.focusedRegion === "prompt.plan") {
          if (toggle?.getAttribute("aria-label") === "Collapse plan") toggle.click();
          requestAnimationFrame(() => live.current.workspace.focusRegion("prompt.composer"));
          return;
        }
        if (toggle?.getAttribute("aria-label") === "Expand plan") toggle.click();
        requestAnimationFrame(() => live.current.workspace.focusRegion("prompt.plan"));
      },
    },
    {
      id: "prompt.focusCalls",
      title: "Reveal Background Tasks",
      description: "Reveal the transcript Background dock, or open the inspector when the dock is absent",
      group: "Prompt",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusCalls),
      when: () => Boolean(document.querySelector("[data-background-work-dock]")) || sessionTasksAvailability().hasTasks || desktopTasksShown(),
      disabledReason: "This session has no background tasks",
      consumeWhenDisabled: true,
      run: () => {
        const reader = document.activeElement?.closest("[data-ui-conversation-reader]");
        if (revealBackgroundWork(reader ? null : activeTasksSessionId(), reader ?? document)) return;
        globalThis.dispatchEvent(
          new CustomEvent(OPEN_BACKGROUND_TASKS_EVENT, {
            detail: { sessionId: activeTasksSessionId() },
          }),
        );
      },
    },
    {
      id: "prompt.focusQueue",
      title: "Open or Close Queue",
      description: "Open and focus queued prompts, or close them when the queue already owns focus",
      group: "Prompt",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusQueue),
      when: () => document.querySelector("[data-desktop-region='prompt.queued']") !== null,
      disabledReason: "The queue is empty",
      run: () => togglePendingRegion(live.current.workspace, "queued"),
    },
    {
      id: "prompt.focusDrafts",
      title: "Open or Close Drafts",
      description: "Browse saved prompts, or return to Composer when Drafts owns focus",
      group: "Prompt",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusDrafts),
      when: () => document.querySelector("[data-desktop-region='prompt.draft']") !== null,
      disabledReason: "The Drafts companion is not available",
      run: () => togglePendingRegion(live.current.workspace, "draft"),
    },
    {
      id: "conversation.toggleFollow",
      title: "Toggle Following",
      description: "Jump to the latest output or pause automatic following",
      group: "Conversation",
      shortcut: "F",
      contexts: ["conversation"],
      when: transcriptShown,
      disabledReason: TRANSCRIPT_HIDDEN_REASON,
      run: () => {
        document.querySelector<HTMLButtonElement>("[data-desktop-conversation-follow]")?.click();
      },
    },
    {
      id: "item.activate",
      title: "Activate Focused Item",
      description: "Run the primary action for the selected queue or draft row",
      group: "Actions",
      regions: ["prompt.queued", "prompt.draft"],
      when: () => document.activeElement?.closest("[data-desktop-item]") !== null,
      disabledReason: "Focus a queue or draft item first",
      run: () => clickFocusedItemAction("default"),
    },
    {
      id: "item.edit",
      title: "Edit Focused Item",
      description: "Open the selected queue or draft row in the editor",
      group: "Actions",
      regions: ["prompt.queued", "prompt.draft"],
      when: () => document.activeElement?.closest("[data-desktop-item]") !== null,
      disabledReason: "Focus a queue or draft item first",
      run: () => clickFocusedItemAction("edit"),
    },
  ];
}

export function buildWorkspaceCommands(live: MutableRefObject<CommandHostState>): DesktopCommand[] {
  return [
    ...discoveryCommands(live),
    ...legacyJumplistCommands(() => live.current.onOpenRecent),
    ...sessionCommands(live),
    ...workspaceCommands(live),
    ...promptCommands(live),
  ];
}
