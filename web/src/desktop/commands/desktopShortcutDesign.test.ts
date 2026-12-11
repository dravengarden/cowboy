import { readDesktopCommandProviderSource } from "../../appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../../../tools/test-assert.ts";
import { readComposerSource } from "../../appSource.test.ts";
import { publishSessionJumpTargets } from "./sessionJump";
import { shortcutRegistrationConflict } from "./shortcutRegistrationPolicy";
import { buildWorkspaceCommands, type CommandHostState } from "./workspaceCommands";
import { tabPinCommands } from "../shell/useDesktopTabActions";
import { DIRECT_ACTIONS, NAVIGATION } from "./shortcutCatalog";
import {
  DESKTOP_SHORTCUTS,
  DESKTOP_WORKSPACE_KEYS,
  desktopLeaderSequence,
} from "./workspaceShortcuts";

const provider = await readDesktopCommandProviderSource();
// The host registers `␣C` through the Conversation/Review view command.
const host =
  (await readFile(new URL("./workspaceCommands.ts", import.meta.url), "utf8")) +
  (await readFile(new URL("../review/conversationViewCommands.ts", import.meta.url), "utf8"));
const composerBindings = await readFile(
  new URL("./DesktopComposerShortcuts.tsx", import.meta.url),
  "utf8",
);
const composer = await readComposerSource();
const sessionActions = await readFile(
  new URL("../useDesktopSessionActions.tsx", import.meta.url),
  "utf8",
);
const workspaceController = await readFile(
  new URL("../DesktopWorkspaceController.tsx", import.meta.url),
  "utf8",
);
const vimRuntime = await readFile(new URL("../vim/imeAutoInsertVim.ts", import.meta.url), "utf8");
const vimFocusExit = await readFile(new URL("../vim/vimFocusExit.ts", import.meta.url), "utf8");
const cockpit = await readFile(new URL("../tiling/useCockpitCommands.ts", import.meta.url), "utf8");

test("the hub checks IME and exclusive ownership before any workspace dispatch", () => {
  const start = provider.indexOf("const onKeyDown = (event: KeyboardEvent): void => {");
  const ime = provider.indexOf("desktopImeOwnsKey(event)", start);
  const overlay = provider.indexOf("const layers = exclusiveLayers()", start);
  const browser = provider.indexOf("isBrowserChord(event", start);
  const modal = provider.indexOf("handleDesktopModalKey(event, modal)", start);
  const dispatch = provider.indexOf("dispatchDesktopCommandPostIme({", start);
  assert(
    start >= 0 &&
      ime > start &&
      overlay > ime &&
      browser > overlay &&
      modal > browser &&
      dispatch > modal,
  );
  assert(provider.includes("desktopCompositionActive()"));
});

test("claimed workspace strokes stop same-node Vim listeners immediately", () => {
  const prefix = provider.indexOf("if (matchesDesktopWorkspacePrefix(event)");
  const continuation = provider.indexOf("export function handleLeaderArmedKeyDown");
  assert(prefix >= 0 && continuation > prefix);
  assert(provider.slice(prefix, prefix + 600).includes("event.stopImmediatePropagation()"));
  assert(
    provider.slice(continuation, continuation + 1600).includes("event.stopImmediatePropagation()"),
  );
});

test("workspace destinations are sequences rather than direct bare keys", () => {
  for (const key of [
    "focusSessions",
    "focusTopbar",
    "focusConversation",
    "focusPlan",
    "focusQueue",
    "focusDrafts",
    "newSession",
    "cycleRegion",
    "resize",
    "settings",
  ]) {
    assert(host.includes(`DESKTOP_WORKSPACE_KEYS.${key}`));
  }
  assertEquals(host.includes('id: "conversation.focusTranscript"'), false);
});

test("the sidebar view menu and root Pin use the registry; focus without Insert is palette-only", () => {
  assert(
    /leaderCommand\(\s*"sessions\.viewMenu",\s*"Sidebar view",\s*DESKTOP_WORKSPACE_KEYS\.sessionsViewMenu/.test(
      cockpit,
    ),
  );
  assert(cockpit.includes("openNavigatorViewMenu(s().geometry.sidebarW > 0, s().revealSidebar)"));
  assert(!cockpit.includes("DESKTOP_WORKSPACE_KEYS.focusPrompt"));
  const live = {
    current: {
      draftOpen: false,
      workspace: { collapsedPanes: { sessions: false, prompt: false, conversation: false } },
    } as CommandHostState,
  };
  const commands = buildWorkspaceCommands(live);
  const focus = commands.find((command) => command.id === "workspace.focusPrompt");
  assert(focus);
  assertEquals(focus.sequence, undefined);
  assertEquals(focus.shortcut, undefined);
  for (const pin of tabPinCommands(
    () => {},
    () => true,
  ))
    assertEquals(shortcutRegistrationConflict(pin, commands), null);
  assert(NAVIGATION.some((row) => row.keys.includes(DESKTOP_SHORTCUTS.sessionsViewMenu)));
  assert(!NAVIGATION.some((row) => row.keys.includes(DESKTOP_SHORTCUTS.pinTab)));
  assert(
    DIRECT_ACTIONS.some(
      (row) => row.keys.includes(DESKTOP_SHORTCUTS.pinTab) && row.title === "Pin or Unpin Tab",
    ),
  );
});

test("global fuzzy search and its aliases never depend on visible Sessions rows", () => {
  const calls: string[] = [];
  const live = {
    current: {
      draftOpen: false,
      workspace: { collapsedPanes: { sessions: false, prompt: false, conversation: false } },
      leader: { open: (layer: string) => calls.push(`leader:${layer}`) },
      openPalette: (scope: string) => calls.push(`palette:${scope}`),
    } as CommandHostState,
  };
  const commands = buildWorkspaceCommands(live);
  const fuzzy = commands.find((command) => command.id === "workspace.fuzzySearch")!;
  const palette = commands.find((command) => command.id === "commandPalette.open")!;
  const jump = commands.find((command) => command.id === "session.jumpVisible")!;
  assertEquals(fuzzy.sequence, desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.switchSession));
  assertEquals(palette.sequence, desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.commandPalette));
  assertEquals(palette.shortcut, DESKTOP_SHORTCUTS.commands);
  assertEquals(jump.sequence, desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsJump));
  for (const command of [fuzzy, palette, jump]) {
    assertEquals(shortcutRegistrationConflict(command, commands), null);
    assertEquals(command.when, undefined);
    assertEquals(command.contexts, undefined);
    assertEquals(command.regions, undefined);
  }

  let mounted = false;
  let visible = false;
  let sidebarReads = 0;
  const row = {
    isConnected: true,
    getClientRects: () => (visible ? [{}] : []),
    getBoundingClientRect: () => ({ top: 1, left: 1, bottom: 2, right: 2, width: 1, height: 1 }),
    matches: () => false,
    closest: () => null,
    parentElement: null,
  };
  const globals = {
    document: {
      querySelector: () => {
        sidebarReads++;
        return mounted ? { querySelector: () => row } : null;
      },
    },
    CSS: { escape: (key: string) => key },
    getComputedStyle: () => ({ visibility: "visible", display: "block" }),
  };
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  try {
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    publishSessionJumpTargets([{ id: "a", label: "a", title: "Alpha", detail: "", current: true }]);
    for (const state of [
      { mounted: false, visible: false },
      { mounted: true, visible: false },
      { mounted: true, visible: true },
    ]) {
      mounted = state.mounted;
      visible = state.visible;
      calls.length = 0;
      sidebarReads = 0;
      fuzzy.run();
      palette.run();
      assertEquals(calls, ["palette:all", "palette:all"]);
      assertEquals(sidebarReads, 0);
      jump.run();
      assertEquals(calls.at(-1), visible ? "leader:sessions" : "palette:sessions");
    }
  } finally {
    publishSessionJumpTargets([]);
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("low-frequency Option letter bindings are palette-only", () => {
  for (const shortcut of ["Alt+/", "Alt+R", "Alt+A", "Alt+S", "Alt+J", "Alt+X", "Alt+E"]) {
    assertEquals(composerBindings.includes(`shortcut: "${shortcut}"`), false);
  }
  for (const hint of ["/", "R", "A", "S", "J", "X", "E"]) {
    assertEquals(composer.includes("`${ALT_LABEL}" + hint + "`,"), false);
  }
  assert(composerBindings.includes('shortcut: "Alt+Enter"'));
  assert(composerBindings.includes("DESKTOP_SHORTCUTS.saveDraft"));
});

test("Stop is global Mod-period and Escape no longer arms navigation", () => {
  const start = sessionActions.indexOf('id: "session.stop"');
  const stop = sessionActions.slice(start, sessionActions.indexOf("}), [busy]);", start));
  assert(start >= 0);
  assert(stop.includes("shortcut: DESKTOP_SHORTCUTS.stop"));
  assert(stop.includes("allowInEditor: true"));
  assertEquals(stop.includes("regions:"), false);
  assertEquals(composer.includes("DESKTOP_WORKSPACE_COMMAND_EVENT"), false);
  assertEquals(composer.includes("cowboy:desktop-workspace-command"), false);
});

test("returning to Prompt preserves Vim mode and caret", () => {
  assert(/composer\s*\?\?\s*composerCommandSink/.test(workspaceController));
  assert(vimRuntime.includes("this.normalizeVimState(preserveMode)"));
  assert(vimFocusExit.includes('closest("[data-desktop-region]") !== null'));
  assert(vimFocusExit.includes("Workspace-prefix navigation preserves the editor's mode"));
});
