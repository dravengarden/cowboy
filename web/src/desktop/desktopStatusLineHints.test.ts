import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  desktopStatusLineHints,
  desktopStatusLineLayerReading,
  desktopStatusLineRegionHints,
  statusLineSyncReading,
} from "./DesktopStatusLine";
import { DesktopStatusLineView } from "./DesktopStatusLineView";
import { HeldMessageCard, HeldMessagesPopover } from "./HeldMessagesPopover";
import type { SyncStatus } from "../syncStatus";
import { DESKTOP_RESIZE_HINT, DESKTOP_SHORTCUTS } from "./commands/workspaceShortcuts";
import type { DesktopPromptStatus } from "./promptBuffer";
import {
  DesktopFocusLayerStore,
  type DesktopFocusLayerEntry,
  pushDesktopFocusLayer,
  removeDesktopFocusLayer,
} from "./desktopLayerFocusStore";

const IDLE_PROMPT: DesktopPromptStatus = {
  kind: "new",
  dirty: false,
  canForce: false,
  sendLabel: "Send",
};

test("conversation transcript status hints keep pure motions and omit button-hosted V/F", () => {
  const history = desktopStatusLineRegionHints(
    "conversation.transcript",
    "history",
    true,
    IDLE_PROMPT,
    false,
  );
  assert.deepEqual(
    history.map((h) => h.keys),
    ["J/K", "Ctrl+D/U", "Ctrl+F/B", "GG/G", "Tab", "H/L"],
  );
  const explore = desktopStatusLineRegionHints(
    "conversation.transcript",
    "explore",
    true,
    IDLE_PROMPT,
    false,
  );
  assert.deepEqual(
    explore.map((h) => h.keys),
    ["J/K", "Ctrl+D/U", "Ctrl+F/B", "GG/G", "P", "N", "Tab", "H/L"],
  );
});

test("prompt composer status hints omit button-hosted send/save/source shortcuts", () => {
  const normalVim = desktopStatusLineRegionHints(
    "prompt.composer",
    "history",
    true,
    IDLE_PROMPT,
    false,
  );
  assert.deepEqual(normalVim, [{ keys: "Esc", label: "Normal" }]);

  const normalNoVim = desktopStatusLineRegionHints(
    "prompt.composer",
    "history",
    false,
    IDLE_PROMPT,
    false,
  );
  assert.deepEqual(normalNoVim, []);

  const queuedVim = desktopStatusLineRegionHints(
    "prompt.composer",
    "history",
    true,
    { kind: "queued", dirty: true, canForce: false, sendLabel: "Deliver…" },
    false,
  );
  assert.deepEqual(
    queuedVim.map((h) => h.keys),
    ["Esc", "[q/]q", "ZQ"],
  );
});

test("ordinary status hints omit button-hosted Answer, Stop, and toggleSessions while keeping Window and Resize", () => {
  const hints = desktopStatusLineHints({
    focusedRegion: "sessions.rail",
    projection: "history",
    vimEnabled: true,
    promptStatus: IDLE_PROMPT,
    documentMode: false,
    hasSessionItems: true,
    reorderable: false,
    resizingLayout: false,
    workspaceCommandMode: false,
  });
  const keys = hints.map((h) => h.keys);
  assert(keys.includes("J/K"));
  assert(keys.includes("Ctrl+H/J/K/L"));
  assert(keys.includes(DESKTOP_SHORTCUTS.switchSession));
  assert(keys.includes(DESKTOP_RESIZE_HINT));
  assert(!keys.includes(DESKTOP_SHORTCUTS.toggleSessions));
  assert(!keys.includes(DESKTOP_SHORTCUTS.stop));
});

test("DesktopStatusLineView mounts residual hints in a yield-first center slot", () => {
  const html = renderToStaticMarkup(
    createElement(DesktopStatusLineView, {
      modeLabel: "NORMAL",
      modeTooltip: "Workspace mode: normal",
      paneLabel: "CONVERSATION",
      hints: [
        { keys: "J/K", label: "Scroll" },
        { keys: "GG/G", label: "Oldest/latest" },
      ],
      syncLabel: "LIVE",
      syncColor: "success.main",
      syncTooltip: "Connected",
      syncLive: true,
    }),
  );
  assert.match(html, /data-desktop-status-hints-slot/);
  assert.match(html, /data-ui-yield-first="true"/);
  assert.match(html, /Scroll/);
  assert.match(html, /Oldest\/latest/);
});

const BASE_HINT_OPTIONS = {
  focusedRegion: "conversation.transcript",
  projection: "history" as const,
  vimEnabled: true,
  promptStatus: IDLE_PROMPT,
  documentMode: false,
  hasSessionItems: true,
  reorderable: false,
  resizingLayout: false,
  workspaceCommandMode: false,
};
test("Sessions status strip hands only the expanded row's verbs to the card footer", () => {
  const keys = (sidebarHints: string) => desktopStatusLineHints({
    ...BASE_HINT_OPTIONS, focusedRegion: "sessions.list", sidebarHints,
  }).map((hint) => hint.keys);
  const collapsed = keys("R M , F X S gh| za");
  for (const key of ["R", "M", ",", "F", "X", "S", "A", "N", "zM/zR"]) assert(collapsed.includes(key));
  assert(!collapsed.includes("gh") && !collapsed.includes("za/zM/zR"));
  const expanded = keys("R M , F X S gh|R M , F X S za");
  for (const key of ["R", "M", ",", "F", "X", "S", "gh"]) assert(!expanded.includes(key));
  for (const key of ["A", "N", "J/K", "zM/zR"]) assert(expanded.includes(key));
  const folder = keys("R M , X S A gh|R M , X S A");
  assert(!folder.includes("F") && !folder.includes("A") && folder.includes("za/zM/zR"));
});

const REST_SPOTLIGHT = { armed: false, typed: "" };
const SETTINGS_LAYER: DesktopFocusLayerEntry = {
  id: "settings",
  kind: "modal",
  label: "Settings",
  subLabel: "Appearance",
  mode: "NORMAL",
};

test("modal status replaces workspace hints and exposes its focused section and mode", () => {
  const reading = desktopStatusLineLayerReading(SETTINGS_LAYER, REST_SPOTLIGHT);
  assert.equal(reading?.modeLabel, "MODAL");
  assert.equal(reading.paneLabel, "SETTINGS");
  assert.equal(reading.regionSegment, "APPEARANCE · NORMAL");
  assert.deepEqual(desktopStatusLineHints({ ...BASE_HINT_OPTIONS, topLayer: SETTINGS_LAYER }), [
    { keys: "j/k", label: "Move" },
    { keys: "⌃H/⌃L", label: "Pane" },
    { keys: "Esc", label: "Close" },
  ]);
  const insert = {
    ...SETTINGS_LAYER,
    mode: "INSERT" as const,
    hints: [{ keys: "Esc", label: "Normal" }],
  };
  assert.equal(
    desktopStatusLineLayerReading(insert, REST_SPOTLIGHT)?.regionSegment,
    "APPEARANCE · INSERT",
  );
  assert.deepEqual(
    desktopStatusLineHints({ ...BASE_HINT_OPTIONS, topLayer: insert }),
    insert.hints,
  );
});

test("popup status has its own hints and takes precedence over an armed leader or resize", () => {
  const popup: DesktopFocusLayerEntry = { id: "popup", kind: "popup", label: "New work tab" };
  const reading = desktopStatusLineLayerReading(popup, { armed: true, typed: "W" }, "group:w");
  assert.equal(reading?.modeLabel, "POPUP");
  assert.equal(reading.paneLabel, "NEW WORK TAB");
  assert.equal(reading.regionSegment, null);
  assert.deepEqual(
    desktopStatusLineHints({
      ...BASE_HINT_OPTIONS,
      resizingLayout: true,
      workspaceCommandMode: true,
      topLayer: popup,
    }),
    [
      { keys: "j/k", label: "Move" },
      { keys: "↵", label: "Select" },
      { keys: "Esc", label: "Close" },
    ],
  );
});

test("leader status follows the current group and advertises only Back and Close", () => {
  const leader: DesktopFocusLayerEntry = { id: "leader", kind: "leader", label: "␣" };
  assert.equal(desktopStatusLineLayerReading(leader, { armed: true, typed: "" })?.paneLabel, "␣");
  const reading = desktopStatusLineLayerReading(leader, { armed: true, typed: "S" }, "group:s");
  assert.equal(reading?.modeLabel, "LEADER");
  assert.equal(reading.paneLabel, "␣S");
  assert.equal(reading.regionSegment, "SESSIONS");
  assert.deepEqual(desktopStatusLineHints({ ...BASE_HINT_OPTIONS, topLayer: leader }), [
    { keys: "Backspace", label: "Back" },
    { keys: "Esc", label: "Close" },
  ]);
});

test("closing a popup over Settings restores Settings, then the exact workspace hints", () => {
  const store = new DesktopFocusLayerStore(() => undefined);
  const customHints = [{ keys: "L", label: "Choose location" }];
  store.push(SETTINGS_LAYER);
  store.push({ id: "popup", kind: "popup", label: "Create", hints: customHints });
  assert.equal(desktopStatusLineLayerReading(store.top(), REST_SPOTLIGHT)?.paneLabel, "CREATE");
  assert.deepEqual(
    desktopStatusLineHints({ ...BASE_HINT_OPTIONS, topLayer: store.top() }),
    customHints,
  );
  store.remove("popup");
  assert.equal(desktopStatusLineLayerReading(store.top(), REST_SPOTLIGHT)?.paneLabel, "SETTINGS");
  store.remove(SETTINGS_LAYER.id);
  assert.equal(desktopStatusLineLayerReading(store.top(), REST_SPOTLIGHT), undefined);
  assert.deepEqual(
    desktopStatusLineHints({ ...BASE_HINT_OPTIONS, topLayer: store.top() }),
    desktopStatusLineHints(BASE_HINT_OPTIONS),
  );
});

test("status view projects top-layer caps as live without brightening covered workspace commands", () => {
  pushDesktopFocusLayer(SETTINGS_LAYER);
  try {
    const html = renderToStaticMarkup(
      createElement(DesktopStatusLineView, {
        focusLayer: SETTINGS_LAYER,
        modeLabel: "MODAL",
        modeTooltip: "Modal: Settings",
        paneLabel: "SETTINGS",
        regionSegment: "APPEARANCE · NORMAL",
        hints: [
          { keys: "j/k", label: "Move" },
          { keys: "Esc", label: "Close" },
        ],
        allHighPriority: true,
        stageReading: { layoutLabel: "GRID:DEFAULT", attention: { count: 0 } },
        onOpenCommands: () => undefined,
        syncLabel: "LIVE",
        syncColor: "success.main",
        syncTooltip: "Connected",
        syncLive: true,
      }),
    );
    assert.match(html, /data-desktop-status-kind="modal"/);
    assert.match(html, /APPEARANCE · NORMAL/);
    assert.doesNotMatch(html, /GRID:DEFAULT/);
    assert.match(html, /aria-label="j\/k" data-shortcut-state="available"/);
    assert.match(html, /aria-label="Esc" data-shortcut-state="available"/);
    assert.match(html, /aria-label="Space " data-shortcut-state="inactive"/);
  } finally {
    removeDesktopFocusLayer(SETTINGS_LAYER.id);
  }
});

test("Desktop sync status uses Layer N's red, framed 18px pill for outages", () => {
  const paint = (syncPhase: import("../syncStatus").SyncPhase, syncLabel: string) =>
    renderToStaticMarkup(
      createElement(DesktopStatusLineView, {
        modeLabel: "NORMAL",
        modeTooltip: "Workspace mode: normal",
        paneLabel: "CONVERSATION",
        hints: [],
        syncLabel,
        syncPhase,
        // The view must not fall back to the former warning text paint.
        syncColor: "warning.main",
        syncTooltip: "Connection detail",
        syncLive: false,
        onRetrySync: () => undefined,
      }),
    );
  const html = paint("unreachable", "Can't reach Matrix");
  assert.match(html, /data-desktop-sync-slot/);
  assert.match(html, /data-ui-toast-pill="error"/);
  assert.match(
    html,
    /background-image:linear-gradient\(var\(--cb-status-error-bg\), var\(--cb-status-error-bg\)\)/,
  );
  assert.match(html, /border:1px solid var\(--cb-status-error-border\)/);
  assert.match(html, /color:var\(--cb-status-error-fg\)/);
  assert.match(html, /border-radius:3px/);
  assert.match(html, /data-testid="CloseRoundedIcon"/);
  assert.match(html, /Can(?:&#x27;|&#39;|')t reach Matrix/);
  assert.match(html, /data-desktop-sync-retry/);
  assert.match(paint("offline", "Offline"), /data-ui-toast-pill="error"/);
  assert.match(paint("auth_required", "Sign in to sync"), /data-ui-toast-pill="error"/);
  for (const phase of ["connecting", "waiting", "degraded", "live"] as const) {
    assert.doesNotMatch(paint(phase, phase), /data-ui-toast-pill="error"/);
  }
  assert.doesNotMatch(paint("live", "LIVE"), /data-desktop-sync-retry/);
});

test("other-session held messages have a warning action separate from the healthy LIVE slot", () => {
  const held = [
    { id: "current", ids: ["current-id"] },
    { id: "other", ids: ["other-1", "other-2"] },
  ];
  const raw: SyncStatus = {
    phase: "live",
    since: 0,
    updateReady: false,
    outbox: { pending: 0, held: 3, sessions: ["current", "other"] },
  };
  const paint = (phase: SyncStatus["phase"]) => {
    const { heldSessions, ...sync } = statusLineSyncReading(
      { ...raw, phase },
      held,
      "current",
      2000,
    );
    assert.deepEqual(heldSessions, [held[1]]);
    return renderToStaticMarkup(
      createElement(DesktopStatusLineView, {
        ...sync,
        modeLabel: "NORMAL",
        modeTooltip: "Workspace mode: normal",
        paneLabel: "CONVERSATION",
        hints: [],
        onRetrySync: () => undefined,
        heldMessages: createElement(HeldMessagesPopover, { count: 2, children: () => null }),
      }),
    );
  };
  const reading = statusLineSyncReading(raw, held, "current", 2000);
  assert.equal(reading.syncLive, true);
  assert.equal(reading.syncLabel, "LIVE");
  assert.equal(reading.syncColor, "success.main");
  assert.equal(reading.syncTooltip, "Connected to Matrix.");
  const html = paint("live");
  assert.match(html, /data-desktop-held-attention/);
  assert.match(html, /aria-label="2 messages need attention"/);
  assert.match(html, /data-ui-chrome-action="warning"/);
  assert.match(html, /var\(--cb-status-warning-border\)/);
  assert.match(html, /data-ui-opens/);
  assert.match(html, /aria-haspopup="dialog" aria-expanded="false"/);
  assert.match(html, />LIVE</);
  assert.doesNotMatch(html, /data-desktop-sync-retry/);
  assert.match(paint("unreachable"), /data-desktop-sync-retry/);
  assert.doesNotMatch(paint("fenced"), /data-desktop-sync-retry/);
});

test("held message cards expose each delivery action without a fake sync shortcut", () => {
  const action = () => undefined;
  const paint = (canSaveDraft: boolean) =>
    renderToStaticMarkup(
      createElement(HeldMessageCard, {
        row: { id: "m1", text: "Message preview", attachments: 1, canSaveDraft },
        canGo: true,
        onGo: action,
        onRetry: action,
        onDraft: action,
        onDiscard: action,
      }),
    );
  const html = paint(true);
  for (const label of [
    "Message preview",
    "1 attachment",
    "Go",
    "Retry",
    "Save as draft",
    "Discard",
  ])
    assert.ok(html.includes(label), label);
  assert.match(html, /data-ui-opens/);
  assert.match(html, /data-desktop-held-message="m1"/);
  assert.doesNotMatch(html, /data-desktop-sync-retry|data-ui-keycap/);
  assert.match(paint(false), /<button[^>]*disabled=""[^>]*>[\s\S]*?Save as draft/);
});

test("transcript caret and visual modes replace message verbs only while the reader owns focus", () => {
  const reading = {
    sessionId: "reader",
    mode: "caret" as const,
    pending: null,
    count: 0,
    searching: false,
  };
  const caret = desktopStatusLineHints({ ...BASE_HINT_OPTIONS, transcriptVim: reading });
  assert.deepEqual(
    caret.slice(0, 3).map((hint) => hint.label),
    ["Select", "Yank line", "Exit caret"],
  );
  assert(caret.some((hint) => hint.keys === "v/V"));
  assert(!caret.some((hint) => hint.label === "Scroll"));
  const visual = desktopStatusLineHints({
    ...BASE_HINT_OPTIONS,
    transcriptVim: { ...reading, mode: "visual" },
  });
  assert(visual.some((hint) => hint.label === "Other end"));
  assert.deepEqual(
    visual.slice(0, 2).map((hint) => hint.keys),
    ["y/Enter", "Esc"],
  );
  assert.deepEqual(
    desktopStatusLineHints({
      ...BASE_HINT_OPTIONS,
      transcriptVim: { ...reading, searching: true },
    }),
    [
      { keys: "Enter", label: "Find" },
      { keys: "Esc", label: "Cancel search", claimHint: true },
    ],
  );
  assert.deepEqual(
    desktopStatusLineHints({
      ...BASE_HINT_OPTIONS,
      focusedRegion: "prompt.composer",
      transcriptVim: reading,
    }),
    desktopStatusLineHints({ ...BASE_HINT_OPTIONS, focusedRegion: "prompt.composer" }),
  );
  assert.deepEqual(
    desktopStatusLineHints({
      ...BASE_HINT_OPTIONS,
      topLayer: SETTINGS_LAYER,
      transcriptVim: reading,
    }),
    desktopStatusLineHints({ ...BASE_HINT_OPTIONS, topLayer: SETTINGS_LAYER }),
  );
});

test("Move pick projects only its registered residual hints", () => {
  const layer: DesktopFocusLayerEntry = {
    id: "desktop-leader",
    kind: "leader",
    label: "Move pick",
    hints: [
      { keys: "a–z", label: "File here" },
      { keys: "⌫", label: "Clear" },
      { keys: "Esc", label: "Cancel" },
    ],
  };
  assert.equal(desktopStatusLineLayerReading(layer, REST_SPOTLIGHT)?.modeLabel, "MOVE");
  assert.deepEqual(desktopStatusLineHints({ ...BASE_HINT_OPTIONS, topLayer: layer }), layer.hints);
});

test("approval status hints use widget motions, with answer letters on the chips", () => {
  assert.deepEqual(
    desktopStatusLineRegionHints("conversation.approval", "history", true, IDLE_PROMPT, false),
    [
      { keys: "J/K", label: "Move" },
      { keys: "1–9", label: "Pick" },
      { keys: "I", label: "Edit" },
      { keys: "Esc", label: "Back" },
    ],
  );
});
