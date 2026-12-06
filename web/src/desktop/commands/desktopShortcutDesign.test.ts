import { readDesktopCommandProviderSource } from "../../appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../../../tools/test-assert.ts";
import { readComposerSource } from "../../appSource.test.ts";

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
    "focusPrompt",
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
  assert(vimRuntime.includes('closest("[data-desktop-region]") !== null'));
  assert(vimRuntime.includes("Workspace-prefix navigation is focus movement"));
});
