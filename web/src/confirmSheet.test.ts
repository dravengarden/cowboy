import { readDesktopTopBarSource, readProviderManagementSource } from "./appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { readAppSource, readComposerSource } from "./appSource.test.ts";

const sheetSource = await readFile(new URL("./Sheet.tsx", import.meta.url), "utf8");
const composerSource = await readComposerSource();
const reloadSource = await readFile(new URL("./SessionReloadDialog.tsx", import.meta.url), "utf8");
const fullscreenSource = await readFile(
  new URL("./FullscreenComposer.tsx", import.meta.url),
  "utf8",
);
const appSource = await readAppSource();
const infoSource = await readFile(new URL("./InfoSheet.tsx", import.meta.url), "utf8");
const providerSource = await readProviderManagementSource();
const desktopTopBarSource = await readDesktopTopBarSource();
const desktopSessionActionsSource = await readFile(
  new URL("./desktop/useDesktopSessionActions.tsx", import.meta.url),
  "utf8",
);

test("ConfirmSheet forces the compact Obsidian card on mobile and tablet", () => {
  assert(sheetSource.includes("export function ConfirmSheet("));
  assert(sheetSource.includes("export function useConfirmSheetSurface("));
  assert(sheetSource.includes('return useSurfaceProfile().kind !== "desktop"'));
  assert(sheetSource.includes("forceSheet={forceSheet}"));
  assert(sheetSource.includes("portal"));
  assert(sheetSource.includes("<ObsidianSheet"));
  assert(sheetSource.includes("useCompactCard"));
  assert(sheetSource.includes('mobileDismiss={actions == null ? "footer" : "none"}'));
});

test("phone-facing confirmation prompts use ConfirmSheet, not a raw Dialog", () => {
  const phoneFacing = [
    composerSource,
    reloadSource,
    fullscreenSource,
    appSource,
    infoSource,
    providerSource,
  ];
  for (const source of phoneFacing) {
    assert(source.includes("<ConfirmSheet"));
    assertEquals(source.includes("<Dialog\n"), false);
    assertEquals(source.includes("<Dialog "), false);
  }
  assert(composerSource.includes('title="Stop the running turn?"'));
  assert(composerSource.includes("title={action !== null ? `${action.label}?`"));
  assert(reloadSource.includes('title="Reload this session?"'));
  assert(fullscreenSource.includes('title="Ignore modifications?"'));
  assert(appSource.includes('"Delete this Machine?"'));
  assertEquals(appSource.includes('title="Roll out this update?"'), false);
  assert(infoSource.includes("Use nearest reset now?"));
  assertEquals(providerSource.includes("Uninstall ${"), false);
});

test("desktop-owned session confirms stay centered dialogs", () => {
  assert(desktopSessionActionsSource.includes("<SessionActionConfirmSheet"));
  assert(desktopSessionActionsSource.includes('title="Clear conversation?"'));
  assert(desktopSessionActionsSource.includes("<DialogTitle>Compact conversation?</DialogTitle>"));
  assertEquals(desktopSessionActionsSource.includes("<ConfirmSheet"), false);
  assertEquals(desktopTopBarSource.includes("<ConfirmSheet"), false);
});

test("Desktop Sheet and ConfirmSheet share frosted DesktopModal material and opt-in Mod+Enter confirm", () => {
  assert(sheetSource.includes("InstantModalTransition"));
  assert(sheetSource.includes("desktopDialogSlotProps"));
  assert(sheetSource.includes("disableScrollLock"));
  assert(sheetSource.includes("useConfirmEnter(confirmReady"));
  assert(sheetSource.includes("owner: dialogRef"));
  assert(
    sheetSource.includes("const activeConfirm = explicitActions == null ? confirm : undefined"),
  );
  assert(sheetSource.includes('e.code === "NumpadEnter"'));
  assert(sheetSource.includes("!forceSheet ? { owner: dialogRef } : {}"));
});
