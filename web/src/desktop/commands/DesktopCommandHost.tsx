import { useDesktopInsertCommand } from "../editorInsert";
import { DESKTOP_TOGGLE_EMPTY_DRAFTS_EVENT } from "../promptBuffer";
import { callsDockLegacyEnabled } from "../../backgroundTasks";
import { OPEN_BACKGROUND_TASKS_EVENT } from "../../backgroundTaskInspectorState";
import { activeTasksSessionId, sessionTasksAvailability } from "../../tasks/taskEvents";
import { desktopTasksShown } from "../review/desktopWorkView";
import { useMemo, useRef, useState } from "react";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import {
  focusConversationCommand,
  TRANSCRIPT_HIDDEN_REASON,
  transcriptShown,
} from "../review/conversationViewCommands";
import {
  type DesktopCommand,
  useDesktopCommand,
  useDesktopCommandActions,
} from "./DesktopCommandProvider";
import { DesktopCommandPalette } from "./DesktopCommandPalette";
import { useDesktopLeaderOptional } from "./leaderContext";
import { DesktopRecentDialog } from "./DesktopRecentDialog";
import { openUndoHistory } from "../../UndoHistorySheet";
import type { DesktopRecentItem } from "../sessionVisits";
import { DesktopShortcutsDialog } from "./DesktopShortcutsDialog";
import { DesktopLeaderMenu } from "./DesktopLeaderMenu";
import { DesktopHintLayer } from "./DesktopHintLayer";
import {
  DESKTOP_SHORTCUTS,
  DESKTOP_WORKSPACE_KEYS,
  DESKTOP_WORKSPACE_PREFIX,
  desktopLeaderSequence,
} from "./workspaceShortcuts";
import {
  preferredDesktopSplitter,
  visibleDesktopSplitterIds,
} from "../desktopSplitterKeyboard";
import { retrySyncNow } from "../useDesktopStoreControllers";
import {
  DESKTOP_COMPACT_WIDTH_QUERY,
  isPaneZoomed,
} from "../../desktopLayout";

function DesktopCommandRegistration(
  { command }: { command: DesktopCommand },
): null {
  useDesktopCommand(command);
  return null;
}

function sessionsListElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-desktop-region='sessions.list'] ul",
  );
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
  const row = document.activeElement instanceof HTMLElement
    ? document.activeElement.closest<HTMLElement>("[data-desktop-item]")
    : null;
  const focused = row && list?.contains(row) ? row.dataset.desktopItem ?? null : null;
  // The list cancels the event when it handled the action.
  return list?.dispatchEvent(
    new CustomEvent("cowboy:desktop-folders", {
      cancelable: true,
      detail: { action, row: focused },
    }),
  ) === false;
}

function togglePendingRegion(
  workspace: ReturnType<typeof useDesktopWorkspace>,
  kind: "queued" | "draft",
): void {
  const region = `prompt.${kind}`;
  const toggle = document.querySelector<HTMLElement>(
    `[data-desktop-collapse-toggle='${kind}']`,
  );
  if (!toggle) return;
  if (workspace.focusedRegion === region) {
    if (toggle.getAttribute("aria-expanded") === "true") toggle.click();
    requestAnimationFrame(() => workspace.focusRegion("prompt.composer"));
    return;
  }
  if (toggle.getAttribute("aria-expanded") === "false") toggle.click();
  requestAnimationFrame(() => workspace.focusRegion(region));
}

export function DesktopCommandHost({
  onNewSession,
  onOpenSettings,
  recent = [],
  onOpenRecent,
  onRenameSession,
  draftOpen = false,
}: {
  onNewSession: () => void;
  onOpenSettings: () => void;
  /** The jump list without the current item, newest first (sessionVisits). */
  recent?: readonly DesktopRecentItem[];
  onOpenRecent?: (key: string) => void;
  /** Rename the current Session; absent while no Session is open. */
  onRenameSession?: (() => void) | undefined;
  /** A Draft, not a Session, is the workspace item. */
  draftOpen?: boolean;
}): React.JSX.Element {
  const registry = useDesktopCommandActions();
  const workspace = useDesktopWorkspace();
  useDesktopInsertCommand(draftOpen, workspace.focusRegion);
  const leader = useDesktopLeaderOptional();
  const leaderRef = useRef(leader);
  leaderRef.current = leader;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  // Commands are memoized; read the live jump list and handlers at run time.
  const live = useRef({ recent, onOpenRecent, onRenameSession });
  live.current = { recent, onOpenRecent, onRenameSession };
  // The registry changes on every registration; a memo dependency on it
  // would re-register these commands in a loop.
  const registryRef = useRef(registry);
  registryRef.current = registry;
  const openRecent = (key: string): void => {
    live.current.onOpenRecent?.(key);
    // Land where typing continues: the Prompt (a Draft's body is its
    // Prompt region), else the Conversation when Prompt is folded.
    requestAnimationFrame(() =>
      workspace.focusRegion(
        workspace.collapsedPanes.prompt && !key.startsWith("draft:")
          ? "conversation.transcript"
          : "prompt.composer",
      )
    );
  };
  const openRecentRef = useRef(openRecent);
  openRecentRef.current = openRecent;
  const clickFocusedItemAction = (action: "default" | "edit"): void => {
    const item = document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>("[data-desktop-item]")
      : null;
    item?.querySelector<HTMLElement>(
      action === "default"
        ? "[data-desktop-item-action='default']"
        : "[data-desktop-item-action='edit'], button[aria-label='Edit']",
    )?.click();
  };

  const commands = useMemo<DesktopCommand[]>(() => [
    {
      id: "shortcuts.open",
      title: "Keyboard Shortcuts",
      description: "Vim navigation and commands for the current Desktop context",
      group: "Help",
      shortcut: DESKTOP_SHORTCUTS.shortcuts,
      allowInEditor: true,
      run: () => setShortcutsOpen(true),
    },
    {
      id: "commandPalette.open",
      title: "Open Command Palette",
      description: "Search every registered Desktop command",
      group: "Open",
      shortcut: DESKTOP_SHORTCUTS.commands,
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.commandPalette),
      allowInEditor: true,
      run: () => {
        setPaletteOpen(true);
      },
    },
    {
      id: "session.switch",
      title: "Switch Session",
      description: "Label every session with a letter, then press it to open",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.switchSession),
      when: sessionsListMounted,
      run: () => leaderRef.current?.open("sessions"),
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
        if (previous) openRecentRef.current(previous.key);
      },
    },
    {
      id: "session.recent",
      title: "Recent Sessions and Drafts…",
      description: "The jump list: 1–9 open a row, J/K and Enter choose",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.recentSessions),
      when: () => !!live.current.onOpenRecent,
      run: () => setRecentOpen(true),
    },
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
    {
      id: "session.new",
      title: "New Session",
      description: "Create a session in the current directory: the Sessions cursor row's, or the open session's",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.newSession),
      run: () => {
        if (!dispatchSessionFolders("newSession")) onNewSession();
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
      title: "Move Session to Folder…",
      description: "File the selected (or current) session into a folder",
      group: "Session",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsMove),
      when: sessionsListMounted,
      run: () => dispatchSessionFolders("move"),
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
      description: "Retry the Cowboy server connection without waiting",
      group: "Connection",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.reconnect),
      // Offered exactly while a Retry control is on screen.
      when: () => document.querySelector("[data-desktop-sync-retry]") !== null,
      run: retrySyncNow,
    },
    {
      id: "update.reload",
      title: "Reload into the New Version",
      description: "Press the update bar's action: Reload a ready version, Retry or Cancel its download",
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
      id: "settings.open",
      title: "Open Settings",
      group: "Settings",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.settings),
      run: onOpenSettings,
    },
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
      run: () => workspace.focusRegion("topbar.controls"),
    },
    {
      id: "workspace.focusSessions",
      title: "Focus Sessions",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusSessions),
      run: () => workspace.focusPane("sessions"),
    },
    {
      id: "workspace.focusPrompt",
      title: draftOpen ? "Focus Draft" : "Focus Message the Agent",
      description: "Return to the editor without changing its Vim mode or caret",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusPrompt),
      run: () => workspace.focusRegion("prompt.composer"),
    },
    focusConversationCommand(workspace.focusPane, sessionWorkspaceMounted),
    {
      id: "workspace.enterResize",
      title: "Select Layout Resize Bar",
      description:
        "Enter Resize mode on the nearest vertical split, then H/L to move it",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.resize),
      run: () => {
        if (workspace.selectedSplitter !== null) {
          workspace.setSelectedSplitter(null);
          if (workspace.focusedRegion) {
            requestAnimationFrame(() =>
              workspace.focusRegion(workspace.focusedRegion as string)
            );
          }
          return;
        }
        const splitter = preferredDesktopSplitter(
          visibleDesktopSplitterIds(),
          workspace.focusedPane,
        );
        if (splitter) {
          workspace.setSelectedSplitter(splitter);
          requestAnimationFrame(() =>
            document.querySelector<HTMLElement>(
              `[data-desktop-splitter="${CSS.escape(splitter)}"]`,
            )?.focus({ preventScroll: true })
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
      run: () => workspace.cycleRegion(),
    },
    {
      id: "workspace.toggleSessions",
      title: workspace.collapsedPanes.sessions ? "Expand Sessions" : "Collapse Sessions",
      description: "Show or hide the Sessions sidebar",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.toggleSessions),
      run: () => workspace.togglePane("sessions"),
    },
    {
      id: "workspace.togglePrompt",
      title: workspace.collapsedPanes.prompt ? "Expand Prompt" : "Collapse Prompt",
      description: "Show or hide the Prompt column; Conversation takes its width",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.togglePrompt),
      when: sessionWorkspaceMounted,
      run: () => workspace.togglePane("prompt"),
    },
    {
      id: "workspace.toggleConversation",
      title: workspace.collapsedPanes.conversation
        ? "Expand Conversation"
        : "Collapse Conversation",
      description: "Show or hide the Conversation; Prompt takes its width",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.toggleConversation),
      when: sessionWorkspaceMounted,
      run: () => workspace.togglePane("conversation"),
    },
    {
      id: "workspace.toggleZoom",
      title: isPaneZoomed(
          workspace.collapsedPanes,
          !draftOpen,
          globalThis.matchMedia?.(DESKTOP_COMPACT_WIDTH_QUERY).matches ?? false,
        )
        ? "Restore Panes"
        : "Zoom Focused Pane",
      description:
        "Focus the current work pane across the full window, or press again to restore",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.toggleZoom),
      when: () =>
        sessionWorkspaceMounted() ||
        !(globalThis.matchMedia?.(DESKTOP_COMPACT_WIDTH_QUERY).matches ?? false),
      disabledReason: "Only one pane is shown at this width",
      run: () => workspace.toggleZoom(sessionWorkspaceMounted()),
    },
    {
      id: "workspace.expandAllPanes",
      title: "Expand All Panes",
      description: "Restore Sessions, Prompt and Conversation",
      group: "Workspace",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.expandAllPanes),
      when: () =>
        workspace.collapsedPanes.sessions || workspace.collapsedPanes.prompt ||
        workspace.collapsedPanes.conversation,
      disabledReason: "Every pane is already expanded",
      run: () => workspace.expandAllPanes(),
    },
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
        if (workspace.focusedRegion === "prompt.plan") {
          if (toggle?.getAttribute("aria-label") === "Collapse plan") toggle.click();
          requestAnimationFrame(() => workspace.focusRegion("prompt.composer"));
          return;
        }
        if (toggle?.getAttribute("aria-label") === "Expand plan") toggle.click();
        requestAnimationFrame(() => workspace.focusRegion("prompt.plan"));
      },
    },
    {
      id: "prompt.focusCalls",
      title: "Open Background Tasks",
      description: "Show and focus the session's Background Tasks view in the work pane. With the previous Calls panel restored, open or close Calls instead",
      group: "Prompt",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusCalls),
      when: () => callsDockLegacyEnabled()
        ? document.querySelector("[data-desktop-region='prompt.calls'] > *") !== null
        : sessionTasksAvailability().hasTasks || desktopTasksShown() ||
          document.querySelector("[data-desktop-region='prompt.calls'] [data-background-tasks-available='true']") !== null,
      disabledReason: "This session has no background tasks",
      consumeWhenDisabled: true,
      run: () => {
        if (!callsDockLegacyEnabled()) {
          const domSession = document.querySelector<HTMLElement>("[data-desktop-region='prompt.calls'] [data-background-tasks-available='true']")?.dataset["backgroundTasksSession"];
          globalThis.dispatchEvent(new CustomEvent(OPEN_BACKGROUND_TASKS_EVENT, { detail: { sessionId: activeTasksSessionId() ?? domSession } }));
          return;
        }
        const toggle = document.querySelector<HTMLElement>("[data-desktop-region='prompt.calls'] button[aria-label='Expand calls'], [data-desktop-region='prompt.calls'] button[aria-label='Collapse calls']");
        if (workspace.focusedRegion === "prompt.calls") {
          if (toggle?.getAttribute("aria-label") === "Collapse calls") toggle.click();
          workspace.focusRegion("prompt.composer");
          return;
        }
        const running = document.querySelector<HTMLElement>("[data-desktop-region='prompt.calls'] [data-call-chip]");
        if (running && toggle?.getAttribute("aria-label") === "Expand calls") {
          running.click();
          return;
        }
        if (toggle?.getAttribute("aria-label") === "Expand calls") toggle.click();
        workspace.focusRegion("prompt.calls");
      },
    },
    {
      id: "prompt.focusQueue",
      title: "Open or Close Queue",
      description:
        "Open and focus queued prompts, or close them when the queue already owns focus",
      group: "Prompt",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusQueue),
      when: () => document.querySelector("[data-desktop-region='prompt.queued']") !== null,
      disabledReason: "The queue is empty",
      run: () => togglePendingRegion(workspace, "queued"),
    },
    {
      id: "prompt.focusDrafts",
      title: "Open or Close Drafts",
      description:
        "Open and focus parked drafts (or start a new draft when empty), or close them when drafts already own focus",
      group: "Prompt",
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.focusDrafts),
      when: () => sessionWorkspaceMounted(),
      disabledReason: "Open a session first",
      run: () => {
        const panel = document.querySelector<HTMLElement>(
          "[data-desktop-region='prompt.draft']",
        );
        if (!panel || panel.dataset.desktopEmptyDrafts === "true") {
          globalThis.dispatchEvent(new CustomEvent(DESKTOP_TOGGLE_EMPTY_DRAFTS_EVENT));
          return;
        }
        togglePendingRegion(workspace, "draft");
      },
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
        document.querySelector<HTMLButtonElement>(
          "[data-desktop-conversation-follow]",
        )?.click();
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
  ], [
    draftOpen,
    onNewSession,
    onOpenSettings,
    workspace,
  ]);

  return (
    <>
      {commands.map((command) => (
        <DesktopCommandRegistration key={command.id} command={command} />
      ))}
      <DesktopLeaderMenu />
      <DesktopHintLayer />
      <DesktopShortcutsDialog
        open={shortcutsOpen}
        onClose={(): void => setShortcutsOpen(false)}
      />
      <DesktopRecentDialog
        open={recentOpen}
        items={recent}
        onClose={(): void => setRecentOpen(false)}
        onOpen={(key): void => openRecentRef.current(key)}
      />
      {paletteOpen && (
        <DesktopCommandPalette onClose={(): void => setPaletteOpen(false)} />
      )}
    </>
  );
}
