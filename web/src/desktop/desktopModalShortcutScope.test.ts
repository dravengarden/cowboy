import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert } from "../../../tools/test-assert.ts";
import { readAppSource } from "../appSource.test.ts";

const modalSource = await readFile(
  new URL("./DesktopModal.tsx", import.meta.url), "utf8",
);
const appSource = await readAppSource();
const mainSource = await readFile(
  new URL("../main.tsx", import.meta.url), "utf8",
);
const desktopAppSource = await readFile(
  new URL("./DesktopApp.tsx", import.meta.url), "utf8",
);

test("DesktopModal owns shortcuts across its complete dialog root", () => {
  assert(
    modalSource.includes(
      "onShortcutKeyDown?: KeyboardEventHandler<HTMLDivElement>",
    ),
  );
  assert(!modalSource.includes("onKeyDown={onShortcutKeyDown}"));
  assert(modalSource.includes("root: { onKeyDown: onShortcutKeyDown }"));
});

test("desktop Session actions use the anchored dropdown shortcut scope", () => {
  const start = appSource.indexOf("function handleDesktopSessionMenuKeyDown(");
  const end = appSource.indexOf("type OpenSessionMenuProps", start);
  const sessionMenu = appSource.slice(start, end);

  assert(start >= 0);
  assert(end > start);
  assert(sessionMenu.includes("desktopImeOwnsKey(event.nativeEvent)"));
  assert(sessionMenu.includes('"[data-session-shortcut]"'));
});

test("Desktop owns the native Escape guard instead of the shared app root", () => {
  assert(!mainSource.includes("claimModalEscape"));
  assert(!mainSource.includes('addEventListener("keydown"'));
  assert(desktopAppSource.includes("installDesktopNativeEscapeGuard"));
});
