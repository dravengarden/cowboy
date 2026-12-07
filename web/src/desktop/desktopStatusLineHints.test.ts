import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  desktopStatusLineHints,
  desktopStatusLineRegionHints,
} from "./DesktopStatusLine";
import { DesktopStatusLineView } from "./DesktopStatusLineView";
import { DESKTOP_RESIZE_HINT, DESKTOP_SHORTCUTS } from "./commands/workspaceShortcuts";
import type { DesktopPromptStatus } from "./promptBuffer";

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
