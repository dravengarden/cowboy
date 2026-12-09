import { readDesktopCommandProviderSource } from "../../appSource.test.ts";
import { test } from "bun:test";
import { assertEquals } from "../../../../tools/test-assert.ts";
import { desktopOverlayOwnsShortcuts } from "./desktopShortcutScope.ts";

function root(match: boolean): { querySelector: () => unknown } {
  return { querySelector: () => (match ? {} : null) };
}

test("the focused overlay layer suspends workspace shortcuts", () => {
  assertEquals(desktopOverlayOwnsShortcuts(root(true)), true);
  assertEquals(desktopOverlayOwnsShortcuts(root(false)), false);
});

test("the remote Machine browser viewer owns every key while focused", async () => {
  const { remoteViewerOwnsKey } = await import("./desktopShortcutScope");
  const inside = {
    closest: (selector: string) => (selector === "[data-machine-browser-viewer]" ? {} : null),
  };
  const outside = { closest: () => null };
  assertEquals(remoteViewerOwnsKey({ target: inside as unknown as EventTarget }), true);
  assertEquals(remoteViewerOwnsKey({ target: outside as unknown as EventTarget }), false);
  assertEquals(remoteViewerOwnsKey({ target: null }), false);
  // The global router stands aside first: before input Vim, the workspace
  // prefix, Space and the modal leader can claim the key.
  const router = await readDesktopCommandProviderSource();
  const start = router.indexOf("const onKeyDown = (event: KeyboardEvent): void => {");
  const bypass = router.indexOf("if (remoteViewerOwnsKey(event) || event.defaultPrevented)", start);
  assertEquals(start >= 0 && bypass > start, true);
  for (const later of [
    "handleInputVimKey(event)",
    "desktopMenuNavigationKey(event)",
    "matchesDesktopWorkspacePrefix(event)",
    "isDesktopLeaderSpace(event)",
    'armWorkspaceCommand("modal")',
  ]) {
    assertEquals(router.indexOf(later, start) > bypass, true, later);
  }
});

test("a leader Space's keyup is swallowed, never one the remote viewer received", async () => {
  const { swallowLeaderSpaceKeyUp, machineBrowserOwnsKeys } = await import(
    "./desktopShortcutScope"
  );
  const inside = {
    closest: (selector: string) => (selector === "[data-machine-browser-viewer]" ? {} : null),
  };
  const outside = { closest: () => null };
  const keyUp = (target: unknown) => {
    const event = {
      code: "Space",
      target,
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
      stopImmediatePropagation() {},
    };
    return event;
  };
  const armed = { current: true };
  const handler = swallowLeaderSpaceKeyUp(armed);
  const remote = keyUp(inside);
  handler(remote as unknown as KeyboardEvent);
  assertEquals(remote.prevented, false);
  assertEquals(armed.current, false);
  armed.current = true;
  const chrome = keyUp(outside);
  handler(chrome as unknown as KeyboardEvent);
  assertEquals(chrome.prevented, true);
  assertEquals(armed.current, false);
  // Surfaces below the Machine browser stand aside while it is open.
  assertEquals(
    machineBrowserOwnsKeys({ target: outside as unknown as EventTarget }, root(true)),
    true,
  );
  assertEquals(
    machineBrowserOwnsKeys({ target: inside as unknown as EventTarget }, root(false)),
    true,
  );
  assertEquals(
    machineBrowserOwnsKeys({ target: outside as unknown as EventTarget }, root(false)),
    false,
  );
});

test("desktopOverlayOwnsShortcuts detects all open canonical/legacy layers, not hidden ones", () => {
  const active = { closest: () => null, matches: () => false };
  const hidden = { closest: () => ({}) };
  const root = (layers: unknown[]) => ({
    querySelector: () => null,
    querySelectorAll: () => layers,
  });
  assertEquals(desktopOverlayOwnsShortcuts(root([])), false);
  assertEquals(desktopOverlayOwnsShortcuts(root([hidden])), false);
  assertEquals(desktopOverlayOwnsShortcuts(root([active, hidden])), true);
});

test("ordinary CM6 printable keys bypass the exclusive layer scan", async () => {
  const router = await readDesktopCommandProviderSource();
  const fastPath = router.indexOf("codeMirrorOwnsTextKey(event, commands.current.values(), normal)");
  const scan = router.indexOf("const layers = exclusiveLayers()");
  assertEquals(fastPath > 0 && fastPath < scan, true);
});
