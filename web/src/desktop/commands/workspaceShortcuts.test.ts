import { test } from "bun:test";
import { assertEquals } from "../../../../tools/test-assert.ts";
import { chromeShortcutConflict } from "./chromeShortcutPolicy.ts";
import { macShortcutConflict } from "./macShortcutPolicy.ts";
import {
  DESKTOP_COMPOSER_FORMAT_CHORDS,
  DESKTOP_LEADER_GROUPS,
  DESKTOP_TAB_KEYS,
  DESKTOP_TAB_GROUP,
  DESKTOP_WORKSPACE_COMMANDS,
  DESKTOP_WORKSPACE_KEYS,
  DESKTOP_SHORTCUTS,
  DESKTOP_DOCUMENT_COMMANDS,
  DESKTOP_DOCUMENT_KEYS,
  desktopLeaderSequence,
  desktopLeaderGroupKey,
  DESKTOP_WORKSPACE_PREFIX,
  desktopLeaderKey,
  desktopLeaderLabel,
  isDesktopLeaderSpace,
  desktopWorkspaceContinuationKey,
  desktopWorkspaceSequenceOwnsKey,
  matchesDesktopWorkspacePrefix,
} from "./workspaceShortcuts.ts";

function keyEvent(overrides: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "k",
    code: "KeyK",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  } as KeyboardEvent;
}

test("workspace prefix matches Command-K on macOS and Alt-K elsewhere", () => {
  assertEquals(matchesDesktopWorkspacePrefix(keyEvent({ metaKey: true }), true), true);
  assertEquals(matchesDesktopWorkspacePrefix(keyEvent({ ctrlKey: true }), true), false);
  assertEquals(matchesDesktopWorkspacePrefix(keyEvent({ altKey: true }), false), true);
  assertEquals(matchesDesktopWorkspacePrefix(keyEvent({ ctrlKey: true }), false), false);
});

test("continuations use physical keys with or without the held prefix modifier", () => {
  const physicalS = { key: "ß", code: "KeyS" };
  assertEquals(desktopWorkspaceContinuationKey(keyEvent(physicalS), true), "s");
  assertEquals(
    desktopWorkspaceContinuationKey(keyEvent({ ...physicalS, metaKey: true }), true),
    "s",
  );
  assertEquals(
    desktopWorkspaceContinuationKey(keyEvent({ ...physicalS, altKey: true }), false),
    "s",
  );
  assertEquals(
    desktopWorkspaceContinuationKey(keyEvent({ ...physicalS, ctrlKey: true }), false),
    null,
  );
});

test("workspace sequence preempts idle IME markers but not real composition", () => {
  const idleImePrefix = keyEvent({
    key: "Process",
    code: "KeyK",
    keyCode: 229,
    metaKey: true,
  });
  assertEquals(desktopWorkspaceSequenceOwnsKey(idleImePrefix, false, false, true), true);
  assertEquals(
    desktopWorkspaceSequenceOwnsKey(
      keyEvent({ metaKey: true, isComposing: true }),
      false,
      false,
      true,
    ),
    false,
  );
  assertEquals(desktopWorkspaceSequenceOwnsKey(idleImePrefix, false, true, true), false);

  const idleImeContinuation = keyEvent({
    key: "Process",
    code: "KeyP",
    keyCode: 229,
  });
  assertEquals(desktopWorkspaceSequenceOwnsKey(idleImeContinuation, true, false, true), true);
  assertEquals(desktopWorkspaceSequenceOwnsKey(idleImeContinuation, true, true, true), false);
});

test("every prefix continuation has one stable command meaning", () => {
  assertEquals(DESKTOP_WORKSPACE_COMMANDS, {
    s: "group:s",
    p: "tabs.pin",
    i: "workspace.insertPrompt",
    t: "group:t",
    c: "workspace.focusConversation",
    v: "review.open",
    l: "prompt.focusPlan",
    g: "prompt.focusCalls",
    q: "prompt.focusQueue",
    d: "prompt.focusDrafts",
    n: "session.new",
    m: "composer.more",
    w: "group:w",
    z: "workspace.toggleZoom",
    u: "group:u",
    b: "group:b",
    "[": "tabs.previous",
    "]": "tabs.next",
    "/": "composer.slash",
    f: "composer.attach",
    a: "group:a",
    j: "composer.jumpFront",
    ",": "settings.open",
    x: "workspace.extensions",
    ".": "sync.retry",
    r: "item.rename",
    o: "session.recent",
    " ": "workspace.fuzzySearch",
    tab: "session.alternate",
    k: "commandPalette.open",
  });
});

test("double leader searches globally and Sessions Jump owns its own grouped path", () => {
  assertEquals(DESKTOP_WORKSPACE_KEYS.switchSession, " ");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.switchSession), "␣␣");
  assertEquals(DESKTOP_WORKSPACE_KEYS.commandPalette, "K");
  assertEquals(DESKTOP_SHORTCUTS.commands, "Mod+Shift+P");
  assertEquals(DESKTOP_WORKSPACE_KEYS.sessionsJump, "SJ");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.sessionsJump), "␣SJ");
  assertEquals(
    desktopLeaderGroupKey({ sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsJump) }),
    { group: "s", key: "j" },
  );
});

test("Window group owns folds and Plan; Zoom and Hint Jump are root commands", () => {
  assertEquals(DESKTOP_LEADER_GROUPS.z, undefined);
  assertEquals(DESKTOP_LEADER_GROUPS.w, "Window");
  assertEquals(DESKTOP_WORKSPACE_KEYS.toggleSessions, "WS");
  assertEquals(DESKTOP_WORKSPACE_KEYS.togglePrompt, "WP");
  assertEquals(DESKTOP_WORKSPACE_KEYS.toggleConversation, "WC");
  assertEquals(DESKTOP_WORKSPACE_KEYS.toggleZoom, "Z");
  assertEquals(DESKTOP_WORKSPACE_KEYS.expandAllPanes, "WA");
  assertEquals(DESKTOP_WORKSPACE_KEYS.panePlan, "WO");
  assertEquals(DESKTOP_WORKSPACE_KEYS.spatialHintJump, ";");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.toggleSessions), "␣WS");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.togglePrompt), "␣WP");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.toggleConversation), "␣WC");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.toggleZoom), "␣Z");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.expandAllPanes), "␣WA");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.panePlan), "␣WO");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.spatialHintJump), "␣;");
  const paths = Object.values(DESKTOP_WORKSPACE_KEYS).filter(Boolean);
  assertEquals(new Set(paths).size, paths.length);
  assertEquals(
    paths.filter((path) => path.startsWith("Z")),
    ["Z"],
  );
  // Physical bracket keys remain positional for tab stepping (`␣[` / `␣]`).
  assertEquals(
    desktopWorkspaceContinuationKey(
      keyEvent({ key: "ü", code: "BracketLeft", metaKey: true }),
      true,
    ),
    "[",
  );
  assertEquals(
    desktopWorkspaceContinuationKey(keyEvent({ key: "+", code: "BracketRight" }), true),
    "]",
  );
});

test("Space arms the leader only as a bare, non-repeated key", () => {
  const space = {
    code: "Space",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
  };
  assertEquals(isDesktopLeaderSpace(space), true);
  // macOS input-source switching, Shift+Space paging and held keys stay native.
  assertEquals(isDesktopLeaderSpace({ ...space, ctrlKey: true }), false);
  assertEquals(isDesktopLeaderSpace({ ...space, metaKey: true }), false);
  assertEquals(isDesktopLeaderSpace({ ...space, shiftKey: true }), false);
  assertEquals(isDesktopLeaderSpace({ ...space, repeat: true }), false);
  assertEquals(isDesktopLeaderSpace({ ...space, code: "KeyK" }), false);
});

test("leader keycaps draw the glyph and key in one label", () => {
  assertEquals(desktopLeaderLabel("n"), "␣N");
  assertEquals(desktopLeaderLabel(" "), "␣␣");
  assertEquals(desktopLeaderLabel("["), "␣[");
  assertEquals(desktopLeaderKey({ sequence: [DESKTOP_WORKSPACE_PREFIX, "N"] }), "n");
  assertEquals(desktopLeaderKey({ sequence: ["G", "1"] }), null);
});

test("rich text uses direct chords, never the leader", () => {
  for (const [id, chord] of Object.entries(DESKTOP_COMPOSER_FORMAT_CHORDS)) {
    const command = `composer.format.${id}`;
    assertEquals(chord.startsWith("Mod+"), true);
    assertEquals(chromeShortcutConflict(command, chord, true), null);
    assertEquals(chromeShortcutConflict(command, chord, false), null);
    assertEquals(macShortcutConflict(command, chord), null);
  }
  assertEquals(DESKTOP_COMPOSER_FORMAT_CHORDS.bold, "Mod+B");
  assertEquals(DESKTOP_COMPOSER_FORMAT_CHORDS.italic, "Mod+I");
  assertEquals("m" in DESKTOP_LEADER_GROUPS, false);
});

test("surface groups double their key to focus and hold its buttons", () => {
  assertEquals(DESKTOP_LEADER_GROUPS.s, "Sessions");
  assertEquals(DESKTOP_WORKSPACE_KEYS.focusSessions, "SS");
  assertEquals(DESKTOP_WORKSPACE_KEYS.focusTopbar, "T");
  // The fold button beside Create (`␣SZ`, Vim's fold prefix).
  assertEquals(DESKTOP_WORKSPACE_KEYS.sessionsFold, "SZ");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.sessionsFold), "␣SZ");
  for (const path of [
    DESKTOP_WORKSPACE_KEYS.sessionsViewMenu,
    DESKTOP_WORKSPACE_KEYS.sessionsNewFolder,
    DESKTOP_WORKSPACE_KEYS.sessionsMove,
    DESKTOP_WORKSPACE_KEYS.sessionsOrganize,
  ]) {
    assertEquals(path.startsWith("S") && path.length === 2, true);
  }
  assertEquals(DESKTOP_WORKSPACE_KEYS.sessionsViewMenu, "SV");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.sessionsViewMenu), "␣SV");
  assertEquals(
    desktopLeaderGroupKey({
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsViewMenu),
    }),
    { group: "s", key: "v" },
  );
});

test("root Pin and Compose Insert are independent, with a Tabs-group pin alias", () => {
  assertEquals(DESKTOP_WORKSPACE_KEYS.pinTab, "P");
  assertEquals(DESKTOP_WORKSPACE_KEYS.insertPrompt, "I");
  assertEquals(DESKTOP_WORKSPACE_COMMANDS.p, "tabs.pin");
  assertEquals(DESKTOP_WORKSPACE_COMMANDS.i, "workspace.insertPrompt");
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.pinTab), "␣P");
  assertEquals(desktopLeaderLabel(`${DESKTOP_TAB_GROUP}${DESKTOP_TAB_KEYS.pin}`), "␣BP");
});

test("previous item is Space-Tab, drawn as one keycap", () => {
  assertEquals(desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.alternateSession), "␣⇥");
  assertEquals(desktopLeaderLabel("Tab"), "␣⇥");
  assertEquals(
    desktopLeaderKey({
      sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.alternateSession),
    }),
    "tab",
  );
  assertEquals(DESKTOP_WORKSPACE_KEYS.recentSessions, "O");
  assertEquals(DESKTOP_WORKSPACE_KEYS.rename, "R");
});

test("an open Draft's actions are root keys, not a group", () => {
  assertEquals("d" in DESKTOP_LEADER_GROUPS, false);
  assertEquals(DESKTOP_DOCUMENT_KEYS.readableWidth, "UW");
  for (const key of Object.keys(DESKTOP_DOCUMENT_COMMANDS)) {
    // Only surface-scoped meaning: Rename (`R`),
    // which maps to the Draft's title on a Draft page.
    const session = DESKTOP_WORKSPACE_COMMANDS[key];
    assertEquals(session === undefined || session === "item.rename", true);
  }
});
