import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { declarationSource, readAppSource, readComposerSource } from "./appSource.test.ts";

const source = await readFile(new URL("./MobileDecisionActions.tsx", import.meta.url), "utf8");
const appSource = await readAppSource();
const mobileProductShellSource = await readFile(
  new URL("./mobile/shell/MobileProductShell.tsx", import.meta.url),
  "utf8",
);

test("mobile decisions use a shared labeled action footer", () => {
  assertEquals(source.includes("export function MobileDecisionActions("), true);
  assertEquals(source.includes("data-mobile-decision-actions"), true);
  assertEquals(source.includes("data-mobile-decision-footer-shelf"), true);
  assertEquals(source.includes('variant="contained"'), true);
  assertEquals(source.includes('justifyContent: "space-between"'), true);
  assertEquals(source.includes('width: "calc(100% + 32px)"'), true);
  assertEquals(source.includes("mx: -2"), true);
  assertEquals(source.includes("MobileSheetActionGroup"), false);
  assertEquals(source.includes("createPortal"), false);
});

test("mobile new session uses labeled Cancel and Create actions", () => {
  const dialog = declarationSource(appSource, "CreateDialog");
  assertEquals(dialog.includes("<MobileDecisionActions"), true);
  assertEquals(dialog.includes("shelf"), true);
  assertEquals(dialog.includes('confirmLabel={creating ? "Creating…" : createLabel}'), true);
  assertEquals(dialog.includes("footerOverlay"), false);
  assertEquals(dialog.includes("data-new-session-footer-actions"), true);
  assertEquals(dialog.includes('data-new-session-footer-actions sx={{ width: "100%" }}'), true);
  assertEquals(dialog.includes("0 -8px 18px"), false);
  assertEquals(
    mobileProductShellSource.includes(
      "[data-detent-sheet='true'][aria-label='Create']:not([data-detent-moving])) [data-mobile-overflow-layer='true']",
    ),
    true,
  );
  assertEquals(
    mobileProductShellSource.includes(
      "[data-detent-sheet='true'][aria-label='Create']:not([data-detent-moving])) [data-detent-sheet='true'] [data-mobile-overflow-layer='true']",
    ),
    true,
  );
  // Toggling a scroller's overflow leaves iOS WebKit unable to scroll it.
  assertEquals(mobileProductShellSource.includes('overflowY: "hidden !important"'), false);
});

test("session title editing uses the shared keyboard-safe Cancel and Save sheet", async () => {
  const composerSource = await readComposerSource();
  const settings = composerSource.slice(
    composerSource.indexOf("function ComposerSheet("),
    composerSource.indexOf("function SessionInfoSection("),
  );
  // Settings hands a touch rename to the same hosted sheet as the sidebar,
  // synchronously in the tap, rather than introducing a second footer or
  // editing lifetime inside a Cover reader.
  assertEquals(settings.includes('requestSessionRename(session, "title");'), true);
  assertEquals(settings.includes("else flushSync(() => {\n      onClose();"), true);
  assertEquals(settings.includes("MobileDecisionDock"), false);
  assertEquals(settings.includes("saveTitleAndClose"), false);
  const fields = await readFile(new URL("./rename/RenameFields.tsx", import.meta.url), "utf8");
  const actions = fields.slice(
    fields.indexOf("function RenameFormActions("),
    fields.indexOf("export function MobileRenameSheet("),
  );
  assertEquals((actions.match(/density=\{mobile \? "touch" : "compact"\}/g) ?? []).length, 2);
  assertEquals(actions.includes('field.finish("cancel")'), true);
  assertEquals(actions.includes('field.finish("save")'), true);
  assertEquals(actions.includes("Cancel"), true);
  assertEquals(actions.includes("Save"), true);
  assertEquals(fields.includes("<RenameFormActions edit={edit} field={field} mobile />"), true);
  assertEquals(fields.includes('enterKeyHint: "done"'), true);
});
