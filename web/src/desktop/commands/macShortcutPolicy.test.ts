import { test } from "bun:test";
import { assertEquals, assertThrows } from "../../../../tools/test-assert.ts";
import {
  assertMacShortcutAllowed,
  macShortcutConflict,
} from "./macShortcutPolicy.ts";

test("macOS destructive and system shortcuts are rejected", () => {
  for (
    const shortcut of [
      "Mod+Q",
      "Mod+W",
      "Mod+H",
      "Mod+M",
      "Mod+Tab",
      "Mod+Space",
      "Ctrl+Mod+Q",
      "Ctrl+Mod+F",
      "Alt+Mod+Escape",
      "Shift+Mod+3",
      "Shift+Mod+4",
      "Shift+Mod+5",
      "Ctrl+Space",
      "Ctrl+Alt+Space",
      "Alt+E",
      "Alt+I",
      "Alt+N",
      "Alt+U",
    ]
  ) {
    assertThrows(() => assertMacShortcutAllowed("test.command", shortcut));
  }
});

test("common Command shortcuts require matching product semantics", () => {
  assertEquals(macShortcutConflict("composer.savePending", "Mod+S"), null);
  assertEquals(macShortcutConflict("session.stop", "Mod+."), null);
  assertEquals(macShortcutConflict("workspace.prefix", "Mod+K"), null);
  assertEquals(macShortcutConflict("update.reload", "Mod+R"), null);
  assertEquals(macShortcutConflict("undo.notice", "Mod+Z"), null);
  assertThrows(() => assertMacShortcutAllowed("unrelated", "Mod+Z"));
  assertThrows(() => assertMacShortcutAllowed("unrelated", "Mod+R"));
  assertThrows(() => assertMacShortcutAllowed("composer.more", "Mod+."));
  assertThrows(() => assertMacShortcutAllowed("unrelated", "Mod+S"));
  assertThrows(() => assertMacShortcutAllowed("unrelated", "Mod+K"));
  assertThrows(() => assertMacShortcutAllowed("settings.open", "Mod+,"));
});

test("macOS direct and fallback workspace chords are safe", () => {
  for (
    const [commandId, shortcut] of [
      ["commandPalette.open", "Mod+Shift+P"],
      ["shortcuts.open", "Mod+/"],
      ["session.slot1", "Alt+1"],
      ["session.slot0", "Alt+0"],
      ["workspace.prefix", "Alt+K"],
    ] as const
  ) {
    assertEquals(macShortcutConflict(commandId, shortcut), null);
  }
  assertThrows(() => assertMacShortcutAllowed("prompt.focusQueue", "Q"));
});

test("pending edits and independent documents own native Save", () => {
  for (
    const id of [
      "composer.savePending",
      "document.save",
    ]
  ) {
    assertEquals(macShortcutConflict(id, "Mod+S"), null);
  }
});
