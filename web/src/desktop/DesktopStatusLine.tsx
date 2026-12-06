import { useDesktopShellChromeController } from "./useDesktopShellChromeController";
import { DesktopStatusLineView, type StatusLineHint } from "./DesktopStatusLineView";
import { useExploreSessionState } from "../explore/exploreStore";
import type { Status } from "../protocol";
import { memo, useEffect, useState, useSyncExternalStore } from "react";
import {
  productSessionAlertVisible,
  subscribeProductSessionAlertVisible,
} from "../auth/productSessionAlertHost";
import {
  retrySyncNow,
  useDesktopStatusHasSessionItems,
  useHeldDeliveries,
  useSyncStatus,
} from "./useDesktopStoreControllers";
import {
  attentionCount,
  syncStatusDetail,
  syncStatusLabel,
  syncStatusTone,
  withHeld,
} from "../syncStatus";
import { useVimMode, VIM_MODE_COLOR } from "../vimModeStore";
import { useVimSetting } from "../vimSetting";
import { useComposerSourceMode } from "../composerSourceMode";
// The single status-line / toolbar prompt-buffer status updates live.
import { type DesktopPromptStatus, useDesktopPromptStatus } from "./promptBuffer";
import { useDesktopWorkspace } from "./DesktopWorkspaceController";
import {
  type DesktopCommand,
  useDesktopCommandActions,
  useDesktopCommandSelector,
} from "./commands/DesktopCommandProvider";
import { topBarRegionHints } from "./topBarRegionHints";
import type { ShortcutAvailability } from "./commands/shortcutAvailability";
import { useImeStatus } from "./vim/imeStatusStore";
import { useVimMacroRecording } from "./vim/macroStatusStore";
import { type DesktopWorkView, useDesktopWorkViewState } from "./review/desktopWorkView";
import {
  DESKTOP_FOCUS_PLAN_SHORTCUT,
  DESKTOP_FOCUS_PROMPT_SHORTCUT,
  DESKTOP_DOCUMENT_KEYS,
  DESKTOP_RESIZE_HINT,
  DESKTOP_APPROVAL_SHORTCUT,
  DESKTOP_SHORTCUTS,
  desktopWorkspaceSequence,
} from "./commands/workspaceShortcuts";

interface RegionHint {
  keys: string;
  label: string;
  availability?: ShortcutAvailability;
  priority?: "high";
}

// Desktop keeps the segment informational; only Mobile offers "Hide reminder".
const NO_ACKNOWLEDGED: ReadonlySet<string> = new Set();

const HISTORY_HINTS: RegionHint[] = [
  { keys: "J/K", label: "Scroll" },
  { keys: "Ctrl+D/U", label: "Half page" },
  { keys: "Ctrl+F/B", label: "Page" },
  { keys: "GG/G", label: "Oldest/latest" },
  { keys: "V", label: "Explore" },
  { keys: "F", label: "Follow" },
  { keys: "Tab", label: "Widget" },
  { keys: "H/L", label: "Close/open" },
];

const EXPLORE_HINTS: RegionHint[] = [
  { keys: "J/K", label: "Page" },
  { keys: "Ctrl+D/U", label: "Half page" },
  { keys: "Ctrl+F/B", label: "Scroll page" },
  { keys: "GG/G", label: "Oldest/latest" },
  { keys: "P", label: "Pages" },
  { keys: "N", label: "New page" },
  { keys: "V", label: "History" },
  { keys: "F", label: "Follow" },
  { keys: "Tab", label: "Widget" },
  { keys: "H/L", label: "Close/open" },
];

const REVIEW_NAVIGATOR_HINTS: RegionHint[] = [
  { keys: "J/K", label: "Row" },
  { keys: "L/Enter", label: "Open" },
  { keys: "H", label: "Collapse/up" },
  { keys: "[/]", label: "Tab" },
  { keys: "/", label: "Filter" },
  { keys: "'", label: "Labels" },
  { keys: DESKTOP_SHORTCUTS.reviewMark, label: "Mark" },
  { keys: DESKTOP_SHORTCUTS.reviewContext, label: "Context" },
  { keys: DESKTOP_SHORTCUTS.focusConversation, label: "Conversation" },
];

const TASKS_ROSTER_HINTS: RegionHint[] = [
  { keys: "J/K", label: "Task" },
  { keys: "Enter", label: "Open" },
  { keys: "[/]", label: "Worker" },
  { keys: "I", label: "Info" },
  { keys: "S", label: "Quote" },
  { keys: DESKTOP_FOCUS_PROMPT_SHORTCUT, label: "Prompt" },
  { keys: DESKTOP_SHORTCUTS.focusConversation, label: "Conversation" },
];

const TASKS_READER_HINTS: RegionHint[] = [
  { keys: "J/K", label: "Scroll" },
  { keys: "[/]", label: "Worker" },
  { keys: "T", label: "Transcript" },
  { keys: "I", label: "Info" },
  { keys: "S", label: "Quote" },
  { keys: "O", label: "Session" },
  { keys: "Shift+L", label: "Locate" },
  { keys: "X", label: "Stop" },
  { keys: DESKTOP_FOCUS_PROMPT_SHORTCUT, label: "Prompt" },
  { keys: DESKTOP_SHORTCUTS.focusConversation, label: "Conversation" },
];

const REVIEW_DOCUMENT_HINTS: RegionHint[] = [
  { keys: "]c/[c", label: "Hunk" },
  { keys: "]f/[f", label: "File" },
  { keys: "]u", label: "Unreviewed" },
  { keys: "]d", label: "Problem" },
  { keys: "gO", label: "Outline" },
  { keys: "K", label: "Hover" },
  { keys: "gd/gr", label: "Definition/refs" },
  { keys: "gt/gT", label: "Tab" },
  { keys: "V", label: "Select" },
  { keys: "Enter", label: "Send" },
  { keys: DESKTOP_SHORTCUTS.reviewMark, label: "Mark" },
  { keys: DESKTOP_SHORTCUTS.reviewChanges, label: "Changes" },
  { keys: DESKTOP_SHORTCUTS.focusConversation, label: "Conversation" },
];

const SESSIONS_LIST_HINTS: RegionHint[] = [
  { keys: "J/K", label: "Row" },
  { keys: "GG/G", label: "First/last" },
  { keys: "'", label: "Labels" },
  { keys: "L/Enter", label: "Open" },
  { keys: "H", label: "Collapse/up" },
  { keys: "Ctrl+D/U", label: "Page" },
  { keys: "zz/zt/zb", label: "View" },
  { keys: "za/zM/zR", label: "Fold" },
  { keys: "A", label: "New session here" },
  { keys: "S", label: "Actions" },
  { keys: ",", label: "Settings" },
  { keys: "R", label: "Rename" },
  { keys: "M", label: "Move to" },
  { keys: "X", label: "Trash" },
  { keys: "N", label: "New folder" },
  { keys: "O", label: "Order mode" },
];

const APPROVAL_HINTS: RegionHint[] = [
  { keys: "Tab", label: "Next field" },
  { keys: "␣1…", label: "Answer" },
  { keys: "Ctrl+K", label: "Transcript" },
];

function regionHints(
  region: string | null,
  status: Status | undefined,
  projection: "history" | "explore",
  sourceMode: boolean,
  live: boolean,
  vim: boolean,
  topBar: readonly RegionHint[],
  promptStatus: DesktopPromptStatus,
  documentMode: boolean,
): RegionHint[] {
  switch (region) {
    case "topbar.controls":
      // The action keys come from the registry (topBarRegionHints), so a
      // conditional action (Verify, Update) is listed exactly while it runs.
      return [{ keys: "H/L", label: "Select" }, { keys: "Enter", label: "Open" }, ...topBar];
    case "sessions.rail":
      return [
        { keys: "J/K", label: "Folder" },
        { keys: "'", label: "Labels" },
        { keys: "L/Enter", label: "Open" },
        { keys: DESKTOP_SHORTCUTS.toggleSessions, label: "Expand list" },
      ];
    case "sessions.list":
      return SESSIONS_LIST_HINTS;
    case "prompt.plan":
      return [
        { keys: "J/K", label: "Step" },
        { keys: "GG/G", label: "First/last" },
        { keys: "Enter", label: "Toggle" },
      ];
    case "prompt.queued":
      return [
        { keys: "J/K", label: "Message" },
        { keys: "I", label: "Edit" },
        { keys: "L/Enter", label: "Normal" },
        { keys: "Mod+Enter", label: "Deliver" },
        { keys: "R", label: "To drafts" },
        { keys: "X", label: "Remove" },
        { keys: "O", label: "Order" },
        { keys: "Esc/H", label: "Canvas" },
      ];
    case "prompt.draft":
      return [
        { keys: "J/K", label: "Message" },
        { keys: "I", label: "Edit" },
        { keys: "L/Enter", label: "Normal" },
        { keys: "N", label: "New draft" },
        { keys: "Mod+Enter", label: "Send" },
        { keys: "T", label: "Schedule" },
        { keys: "X", label: "Remove" },
        { keys: "O", label: "Order" },
        { keys: "Esc/H", label: "Canvas" },
      ];
    case "conversation.approval":
      return APPROVAL_HINTS;
    case "conversation.transcript":
      return projection === "explore" ? EXPLORE_HINTS : HISTORY_HINTS;
    case "review.navigator":
      return REVIEW_NAVIGATOR_HINTS;
    case "review.document":
      return REVIEW_DOCUMENT_HINTS;
    case "tasks.roster":
      return TASKS_ROSTER_HINTS;
    case "tasks.reader":
      return TASKS_READER_HINTS;
    case "prompt.composer": {
      if (documentMode) {
        return [
          ...(vim ? [{ keys: "Esc", label: "Normal" }] : []),
          { keys: "Mod+Enter", label: "Use in Session…" },
          { keys: "Mod+S", label: "Save" },
          { keys: desktopWorkspaceSequence(DESKTOP_DOCUMENT_KEYS.title), label: "Title" },
          { keys: desktopWorkspaceSequence(DESKTOP_DOCUMENT_KEYS.copy), label: "Copy" },
          {
            keys: DESKTOP_SHORTCUTS.toggleSourceMode,
            label: sourceMode ? "Live preview" : "Source",
          },
        ];
      }
      if (promptStatus.kind === "queued") {
        return [
          { keys: "Esc", label: promptStatus.dirty && vim ? "Normal" : "Close" },
          { keys: "Mod+S", label: "Save" },
          { keys: "Mod+Enter", label: "Deliver…" },
          ...(vim
            ? [
                { keys: "[q/]q", label: "Queue" },
                { keys: "ZQ", label: "Discard" },
              ]
            : []),
        ];
      }
      if (promptStatus.kind === "scheduled") {
        return [
          { keys: "Esc", label: promptStatus.dirty && vim ? "Normal" : "Close" },
          { keys: "Mod+S", label: "Save" },
          { keys: "Mod+Enter", label: "Deliver…" },
          ...(vim ? [{ keys: "ZQ", label: "Discard" }] : []),
        ];
      }
      if (promptStatus.kind === "draft" || promptStatus.kind === "new-draft") {
        return [
          { keys: "Esc", label: "Save & back" },
          { keys: "Mod+Enter", label: promptStatus.sendLabel },
          { keys: "Mod+S", label: "Save" },
          ...(promptStatus.canForce ? [{ keys: "Alt+Enter", label: "Delivery" }] : []),
        ];
      }
      return [
        // Only Vim turns Esc into a mode change; without it the editor keeps
        // Esc for its own layers (completion, selection).
        ...(vim ? [{ keys: "Esc", label: "Normal" }] : []),
        {
          keys: "Mod+Enter",
          label: promptStatus.sendLabel || (status === "busy" || !live ? "Send…" : "Send"),
        },
        { keys: "Mod+S", label: "Draft" },
        // The label names the destination, not the current state: a hint
        // describes what the key does next.
        {
          keys: DESKTOP_SHORTCUTS.toggleSourceMode,
          label: sourceMode ? "Live preview" : "Source",
        },
      ];
    }
    default:
      return [];
  }
}

function statusPaneLabel(
  resizing: boolean,
  region: string | null,
  pane: string,
  workView: DesktopWorkView,
  documentMode: boolean,
): string {
  if (resizing) return "layout";
  if (region === "topbar.controls") return "topbar";
  if (documentMode && pane === "prompt") return "draft";
  // The work pane names the view it shows.
  return pane === "conversation" && workView !== "conversation" ? workView : pane;
}

const EMPTY_TOP_BAR_HINTS: readonly RegionHint[] = [];
const EMPTY_TOP_BAR_COMMANDS: readonly DesktopCommand[] = [];

function sameCommandRefs(
  previous: readonly DesktopCommand[],
  next: readonly DesktopCommand[],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let i = 0; i < previous.length; i += 1) {
    if (previous[i] !== next[i]) return false;
  }
  return true;
}

function useStatusLineSubscriptions(focusedRegion: string | null) {
  useSyncExternalStore(
    subscribeProductSessionAlertVisible,
    () => (focusedRegion === "topbar.controls" ? productSessionAlertVisible() : false),
    () => false,
  );
  const topBarCommands = useDesktopCommandSelector(
    (registered) =>
      focusedRegion === "topbar.controls"
        ? registered.filter((command) => command.regions?.includes("topbar.controls"))
        : EMPTY_TOP_BAR_COMMANDS,
    sameCommandRefs,
  );
  const topBarHints =
    focusedRegion === "topbar.controls" ? topBarRegionHints(topBarCommands) : EMPTY_TOP_BAR_HINTS;
  const hasApprovalChoice = useDesktopCommandSelector((registered) =>
    registered.some((command) => command.id.startsWith("approval.choice.")),
  );
  const hasSessionItems = useDesktopStatusHasSessionItems(focusedRegion);
  return { topBarHints, hasApprovalChoice, hasSessionItems };
}

function promptBufferBadge(
  promptStatus: DesktopPromptStatus,
): { label: string; color: string; tooltip: string } | null {
  const pos = promptStatus.index !== undefined ? ` #${String(promptStatus.index + 1)}` : "";
  if (promptStatus.kind === "queued") {
    return promptStatus.holdStatus === "unconfirmed"
      ? {
          label: `QUEUE${pos} · HOLD UNCONFIRMED`,
          color: "warning.main",
          tooltip:
            "Editing queued message offline — server drain hold will be re-confirmed on reconnect",
        }
      : {
          label: `QUEUE${pos}`,
          color: "warning.main",
          tooltip: "Editing queued message in Prompt canvas (auto-drain held)",
        };
  }
  if (promptStatus.kind === "scheduled") {
    return {
      label: promptStatus.scheduleLabel ? `SCHEDULED · ${promptStatus.scheduleLabel}` : "SCHEDULED",
      color: "info.main",
      tooltip: "Editing scheduled draft in Prompt canvas",
    };
  }
  if (promptStatus.kind === "new-draft") {
    return {
      label: "NEW DRAFT",
      color: "primary.main",
      tooltip: "Composing a new session draft in Prompt canvas",
    };
  }
  if (promptStatus.kind === "draft") {
    return {
      label: `DRAFT${pos}`,
      color: "primary.main",
      tooltip: "Editing session draft in Prompt canvas",
    };
  }
  return null;
}

function statusImeBadge(ime: ReturnType<typeof useImeStatus>) {
  const imeLabel =
    ime.phase === "composing"
      ? ime.autoInserted
        ? "IME → INSERT"
        : "IME · COMPOSING"
      : ime.phase === "committed"
        ? "IME · COMMITTED"
        : null;

  return imeLabel
    ? {
        label: imeLabel,
        color: ime.phase === "committed" ? "success.main" : "info.main",
        tooltip: ime.autoInserted
          ? "Cowboy detected native composition and safely entered Vim Insert mode"
          : ime.phase === "committed"
            ? "Native IME composition committed"
            : "Native IME composition is active",
      }
    : null;
}

function useStatusLineSync(sessionId: string | undefined) {
  const rawSync = useSyncStatus();
  const held = useHeldDeliveries();
  // Held rows of this pane's session already show their failure in place;
  // the segment points only at the ones the user is not looking at.
  const sync = withHeld(rawSync, attentionCount(held.sessions, sessionId ?? "", NO_ACKNOWLEDGED));
  const syncLive = sync.phase === "live" && sync.outbox.held === 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (syncLive) return undefined;
    const timer = globalThis.setInterval(() => setNow(Date.now()), 1000);
    return () => globalThis.clearInterval(timer);
  }, [syncLive]);
  const syncLabel = syncStatusLabel(sync, now) ?? "LIVE";
  const syncTone = syncStatusTone(sync.phase);
  return { rawSync, sync, syncLive, now, syncLabel, syncTone };
}
function statusLineMode(
  workspace: ReturnType<typeof useDesktopWorkspace>,
  vimEnabled: boolean,
  vimMode: ReturnType<typeof useVimMode>,
) {
  const { focusedRegion, mode } = workspace;
  const activeElement = document.activeElement instanceof Element ? document.activeElement : null;
  const promptEditorContext =
    focusedRegion === "prompt.composer" ||
    (focusedRegion?.startsWith("prompt.") === true &&
      Boolean(activeElement?.closest(".cm-editor, [data-vim-command-sink]")));
  const resizingLayout = workspace.selectedSplitter !== null;
  const workspaceCommandMode = mode === "command";
  const effectiveMode = resizingLayout
    ? "resize"
    : workspaceCommandMode
      ? "command"
      : promptEditorContext && vimEnabled
        ? vimMode
        : mode;
  const modeColor = resizingLayout
    ? "primary.main"
    : workspaceCommandMode
      ? "secondary.main"
      : promptEditorContext && vimEnabled
        ? (VIM_MODE_COLOR[vimMode] ?? "primary.main")
        : "primary.main";
  return { promptEditorContext, resizingLayout, workspaceCommandMode, effectiveMode, modeColor };
}
export const DesktopStatusLine = memo(function DesktopStatusLine({
  sessionId,
  status,
  documentMode = false,
}: {
  sessionId?: string | undefined;
  status?: Status | undefined;
  documentMode?: boolean | undefined;
}): React.JSX.Element {
  const quotaState = useDesktopShellChromeController();
  const workspace = useDesktopWorkspace();
  const commands = useDesktopCommandActions();
  const { focusedPane, focusedRegion, mode } = workspace;
  const { topBarHints, hasApprovalChoice, hasSessionItems } =
    useStatusLineSubscriptions(focusedRegion);
  const promptStatus = useDesktopPromptStatus();
  const bufferBadge = documentMode ? null : promptBufferBadge(promptStatus);
  const vimEnabled = useVimSetting();
  const sourceMode = useComposerSourceMode();
  const vimMode = useVimMode();
  const ime = useImeStatus();
  const macro = useVimMacroRecording();
  const workView = useDesktopWorkViewState();
  const projection = useExploreSessionState(sessionId ?? "").projection;
  const { rawSync, sync, syncLive, now, syncLabel, syncTone } = useStatusLineSync(sessionId);
  const { promptEditorContext, resizingLayout, workspaceCommandMode, effectiveMode, modeColor } =
    statusLineMode(workspace, vimEnabled, vimMode);
  const needsRegionElement = focusedRegion === "prompt.queued" || focusedRegion === "prompt.draft";
  const regionElement = needsRegionElement
    ? document.querySelector<HTMLElement>(`[data-desktop-region="${CSS.escape(focusedRegion)}"]`)
    : null;
  const promptRegions =
    focusedPane === "prompt" &&
    focusedRegion?.startsWith("prompt.") === true &&
    focusedRegion !== "prompt.composer"
      ? [
          { keys: DESKTOP_FOCUS_PLAN_SHORTCUT, label: "Plan" },
          { keys: DESKTOP_SHORTCUTS.focusCalls, label: "Tasks" },
          { keys: DESKTOP_SHORTCUTS.focusQueue, label: "Queue" },
          { keys: DESKTOP_SHORTCUTS.focusDrafts, label: "Drafts" },
          { keys: DESKTOP_FOCUS_PROMPT_SHORTCUT, label: "Editor" },
        ]
      : [];
  const ordinaryHints: RegionHint[] = [
    ...promptRegions,
    ...regionHints(
      focusedRegion,
      status,
      projection,
      sourceMode,
      rawSync.phase === "live",
      vimEnabled,
      topBarHints,
      promptStatus,
      documentMode,
    ),
    // Window motion works from every region (FOCUS.md "Window motion").
    ...(focusedRegion ? [{ keys: "Ctrl+H/J/K/L", label: "Window" }] : []),
    ...((focusedRegion === "sessions.list" || focusedRegion === "sessions.rail") && hasSessionItems
      ? [{ keys: DESKTOP_SHORTCUTS.switchSession, label: "Switch" }]
      : []),
    ...(regionElement?.dataset.desktopReorderable === "true"
      ? [{ keys: "Shift+J/K", label: "Reorder" }]
      : []),
    // A pending approval answers from every focus (FOCUS.md "Approvals").
    ...(hasApprovalChoice
      ? [{ keys: DESKTOP_APPROVAL_SHORTCUT, label: "Answer", priority: "high" as const }]
      : []),
    ...(status === "busy"
      ? [{ keys: DESKTOP_SHORTCUTS.stop, label: "Stop", priority: "high" as const }]
      : []),
    { keys: DESKTOP_RESIZE_HINT, label: "Resize" },
  ];
  const hints: RegionHint[] = resizingLayout
    ? [
        { keys: "H/L", label: "Resize" },
        { keys: "Shift+H/L", label: "Large step" },
        { keys: "Tab", label: "Next bar" },
        { keys: "Esc/Enter", label: "Done" },
      ]
    : workspaceCommandMode
      ? // The which-key panel lists every armed key; the status line only says
        // how to leave the layer.
        [
          { keys: "Backspace", label: "Back", availability: "available" },
          { keys: "Esc", label: "Cancel", availability: "available" },
        ]
      : ordinaryHints;
  const paneLabel = statusPaneLabel(
    resizingLayout,
    focusedRegion,
    focusedPane,
    workView,
    documentMode,
  );
  const regionLabel = workspace.selectedSplitter ?? focusedRegion;

  const regionSegment =
    regionLabel && regionLabel.split(".").at(-1) !== paneLabel
      ? (regionLabel.split(".").at(-1) ?? regionLabel).toUpperCase()
      : null;
  const imeBadge = statusImeBadge(ime);
  return (
    <DesktopStatusLineView
      modeLabel={effectiveMode.toUpperCase()}
      modeColor={modeColor}
      modeTooltip={
        promptEditorContext && vimEnabled
          ? `Editor Vim mode: ${vimMode}`
          : `Workspace mode: ${mode}`
      }
      paneLabel={paneLabel.toUpperCase()}
      regionSegment={regionSegment}
      regionTooltip={resizingLayout ? "Selected resize bar" : "Focused region"}
      bufferBadge={bufferBadge}
      imeBadge={imeBadge}
      macro={macro}
      hints={hints as readonly StatusLineHint[]}
      allHighPriority={resizingLayout || workspaceCommandMode}
      quota={quotaState.quota}
      quotaLoading={quotaState.loading}
      onOpenUsage={() => {
        commands.execute("topbar.usage", { anyScope: true });
      }}
      status={status}
      syncLabel={syncLabel}
      syncColor={
        sync.phase === "live" && sync.outbox.held > 0 ? "warning.main" : `${syncTone}.main`
      }
      syncTooltip={syncStatusDetail(sync, now)}
      syncLive={syncLive}
      onRetrySync={rawSync.phase === "fenced" ? undefined : (): void => retrySyncNow()}
      fenced={rawSync.phase === "fenced"}
      onReload={() => globalThis.location.reload()}
      onOpenCommands={(): void => {
        commands.execute("commandPalette.open");
      }}
      onOpenShortcuts={(): void => {
        commands.execute("shortcuts.open");
      }}
    />
  );
});
