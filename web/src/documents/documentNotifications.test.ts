import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { DocumentNotifications, showNotice } from "./DocumentNotifications";
import {
  buildWorkspaceCommands,
  type CommandHostState,
  undoNoticeCommand,
} from "../desktop/commands/workspaceCommands";
import { desktopShortcutCaps } from "../desktop/commands/DesktopKeycap";
import { DESKTOP_SHORTCUTS } from "../desktop/commands/workspaceShortcuts";
import { chromeShortcutConflict } from "../desktop/commands/chromeShortcutPolicy";
import { macShortcutConflict } from "../desktop/commands/macShortcutPolicy";
import { shortcutRegistrationConflict } from "../desktop/commands/shortcutRegistrationPolicy";

test("only a Desktop undoable notice exposes the Undo command target and keycap", () => {
  showNotice("Moved to Trash", "undo-fixture");
  const html = render(h(DocumentNotifications));
  const cap = desktopShortcutCaps(DESKTOP_SHORTCUTS.undoNotice)[0];
  assert.ok(html.includes("data-desktop-undo-notice"));
  assert.ok(html.includes(`aria-label="${cap}" data-shortcut-state="available"`));
  assert.match(html, /aria-label="Undo history"/);
  assert.match(html, /aria-label="Space SU"/);
  assert.doesNotMatch(
    render(h(DocumentNotifications, { mobile: true })),
    /data-desktop-undo-notice|data-ui-keycap/,
  );
  showNotice("Copied");
  assert.doesNotMatch(
    render(h(DocumentNotifications)),
    /data-desktop-undo-notice|aria-label="Undo"/,
  );
});

test("Undo is a conditional native semantic in the same workspace registry as Undo history", () => {
  const host = {
    current: {
      workspace: { collapsedPanes: { sessions: false, prompt: false, conversation: false } },
      draftOpen: false,
    } as CommandHostState,
  };
  const commands = buildWorkspaceCommands(host);
  assert.equal(
    commands.find((command) => command.id === "undo.notice"),
    undoNoticeCommand,
  );
  assert.equal(undoNoticeCommand.shortcut, "Mod+Z");
  assert.equal(undoNoticeCommand.allowInEditor, undefined);
  assert.equal(undoNoticeCommand.consumeWhenDisabled, undefined);
  assert.equal(
    shortcutRegistrationConflict(
      undoNoticeCommand,
      commands.filter((command) => command !== undoNoticeCommand),
    ),
    null,
  );
  assert.equal(macShortcutConflict(undoNoticeCommand.id, undoNoticeCommand.shortcut), null);
  for (const mac of [false, true])
    assert.equal(
      chromeShortcutConflict(undoNoticeCommand.id, undoNoticeCommand.shortcut, mac),
      null,
    );
  // No Desktop toast target means the router must leave Mod+Z alone.
  assert.equal(undoNoticeCommand.when?.(), false);
  assert.ok(commands.find((command) => command.id === "undo.history"));
});
