import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { readAppSource } from "./appSource.test.ts";

const appSource = await readAppSource();
const renameHost = await readFile(new URL("./rename/RenameHost.tsx", import.meta.url), "utf8");
const renameFields = await readFile(new URL("./rename/RenameFields.tsx", import.meta.url), "utf8");
const focusHookSource = await readFile(
  new URL("./useDialogInputFocus.ts", import.meta.url),
  "utf8",
);

test("session rename focuses its real input inside the initiating tap", () => {
  const menuClose = appSource.indexOf("flushSync(() => setMenuAnchor(null));");
  const requestRename = appSource.indexOf("onRequestRename(session);", menuClose);
  assert(menuClose >= 0);
  assert(requestRename > menuClose);

  assert(appSource.includes("flushSync(() => requestSessionRename(s));"));
  assert(appSource.includes("<RenameHost desktop={!mobile} />"));
  assert(renameHost.includes("<MobileRenameSheet"));

  // The hosted touch sheet claims its actual native input synchronously in
  // the tap. An inline Desktop field never retries focus after a later blur.
  const renameShell = renameFields.indexOf("function MobileRenameSheet(");
  const hookUse = renameFields.indexOf("useDialogInputFocus(field.input, false);", renameShell);
  assert(renameShell >= 0);
  assert(hookUse > renameShell);
  const layoutFocus = focusHookSource.indexOf("useLayoutEffect(() => {");
  const claim = focusHookSource.indexOf("claim();", layoutFocus);
  const retryGate = focusHookSource.indexOf("if (!retry) return undefined;", claim);
  const deferred = focusHookSource.indexOf("requestAnimationFrame(", retryGate);
  assert(layoutFocus >= 0);
  assert(claim > layoutFocus);
  assert(retryGate > claim);
  assert(deferred > retryGate);
  assert(focusHookSource.includes("target.focus({ preventScroll: true });"));
  assert(focusHookSource.includes("target.select();"));

  const renameOpenerStart = appSource.indexOf("onRequestRename={(s): void => {");
  const renameOpener = appSource.slice(
    renameOpenerStart,
    appSource.indexOf("loaded={sessionsLoaded}", renameOpenerStart),
  );
  assertEquals(renameOpener.includes("claimKeyboard()"), false);
  assertEquals(renameOpener.includes("setTimeout"), false);
});
