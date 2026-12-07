import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserProductTheme } from "../../browserProductTheme";
import { DesktopEditorFormatRow } from "../DesktopEditorFormatRow";
import { DesktopCommandContext } from "../commands/commandRegistryStore";
import { clearNativeCompositionHold } from "../commands/keyIntent";
import { clearImeStatus, setImeComposing } from "../vim/imeStatusStore";
import { guardToolbarClick } from "./PromptChip";

const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
const pendingList = await read("./PromptPendingList.tsx");
const preview = await read("../../MessagePreview.tsx");
const formatRow = await read("../DesktopEditorFormatRow.tsx");
const composerToolbar = await read("../DesktopComposerToolbar.tsx");
const draftToolbar = await read("../DesktopDraftToolbar.tsx");
const foldRow = await read("./PromptFoldRow.tsx");
const chip = await read("./PromptChip.tsx");

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert(from >= 0 && to > from, `Expected source between ${start} and ${end}`);
  return source.slice(from, to);
}

function stylesAfter(source: string, anchor: string): string {
  const from = source.indexOf(anchor);
  assert(from >= 0, `Missing ${anchor}`);
  return between(source.slice(from), "sx={{", "}}");
}

test("desktop pending cards and their read-only previews cannot widen the companion list", () => {
  assert.match(stylesAfter(pendingList, "data-desktop-pending-list"), /overflowX: "hidden"/);
  const row = stylesAfter(pendingList, "data-desktop-item={row.id}");
  assert.match(row, /overflow: "hidden"/);
  assert.match(row, /width: "100%"/);
  assert.match(row, /boxSizing: "border-box"/);
  const title = stylesAfter(pendingList, "title={row.text}");
  assert.match(title, /flex: 1/);
  assert.match(title, /minWidth: 0/);
  assert.match(title, /overflow: "hidden"/);
  assert.match(
    pendingList,
    /<Text role="body" as="div" truncate sx={{ display: "block", maxWidth: "100%" }}/,
  );
  const expanded = between(pendingList, 'maxHeight: "8rem"', "}}");
  for (const property of [
    'width: "100%"',
    "minWidth: 0",
    'overflowX: "hidden"',
    'overflowY: "auto"',
  ]) {
    assert(expanded.includes(property), `Preview requires ${property}`);
  }
  const editor = between(preview, '"& .cm-editor, & .cm-scroller, & .cm-content": {', "},");
  for (const property of ["minWidth: 0", 'maxWidth: "100%"', 'overflowX: "hidden"']) {
    assert(editor.includes(property), `Preview editor requires ${property}`);
  }
  assert.match(preview, /"& \.cm-line": { overflowWrap: "anywhere" }/);
  assert(preview.includes("...livePreviewExtensions()"), "Retain the wrapping live-preview engine");
});

test("session insertion tools are icon-only formatting buttons, not tier-hidden chips", () => {
  const inserts = between(
    formatRow,
    "function DesktopEditorInsertCluster(",
    "function DesktopEditorMoreMenu(",
  );
  for (const id of ["slash", "reference", "attach"]) {
    const spec = between(inserts, `id: "${id}"`, "onClick:");
    assert.match(spec, /hideKeycap: kind === "session"/);
    assert(!spec.includes("formatTier"));
  }
  assert.match(inserts, /fontSize: uiSize\(15\)/);
  assert.match(formatRow, /kind === "session" && !spec\.formatTier && !spec\.hideKeycap/);
  assert.match(formatRow, /@container prompt-format \(max-width: 12rem\)/);

  const noop = () => {};
  const row = createElement(DesktopEditorFormatRow, {
    kind: "session",
    ariaLabel: "Prompt editing",
    menuId: "format-test",
    canInsert: true,
    canAttach: true,
    sourceMode: false,
    scoped: true,
    sourceScope: true,
    prefixAvailable: true,
    overlayOwnsKeys: false,
    moreRef: createRef<HTMLButtonElement>(),
    moreAnchor: null,
    onMoreOpen: noop,
    onMoreClose: noop,
    onSlash: noop,
    onReference: noop,
    onAttach: noop,
    onFormat: noop,
    onToggleSourceMode: noop,
  });
  const html = renderToStaticMarkup(
    createElement(
      BrowserProductTheme,
      null,
      createElement(
        DesktopCommandContext.Provider,
        {
          value: {
            register: () => noop,
            execute: () => false,
            list: () => [],
            getSnapshot: () => [],
            subscribe: () => noop,
          },
        },
        row,
      ),
    ),
  );
  for (const [id, label] of [
    ["slash", "Slash command / skill"],
    ["reference", "Reference a file"],
    ["attach", "Attach image or file"],
  ]) {
    const button = between(html, `data-composer-action="${id}"`, "</button>");
    assert(button.includes(`aria-label="${label}"`));
    assert(!button.includes("<kbd"), `${id} has no inline shortcut keycap`);
    assert(!button.includes("data-composer-action-label"), `${id} is icon-only`);
  }
});

test("Compact keeps its ring or Compress glyph and reading without the redundant cache mark", () => {
  const compact = between(composerToolbar, 'id: "compact"', 'id: "clear"');
  assert(compact.includes('<Progress variant="ring" value={percent}'));
  assert(compact.includes("<Compress />"));
  assert(compact.includes("reading: compact.stale"));
  assert(compact.includes("shortcut: DESKTOP_SHORTCUTS.compact"));
  assert(!compact.includes("CacheImpactMark"));
  assert(between(composerToolbar, 'id: "clear"', 'id: "overflow"').includes("<CacheImpactMark />"));
});

test("transient composition does not drive toolbar disabled paint but still gates dispatch", async () => {
  for (const source of [composerToolbar, draftToolbar, formatRow]) {
    assert(!source.includes("useImeStatus()"), "IME phase must not subscribe the toolbar face");
    assert.doesNotMatch(source, /disabled\s*[:=][^\n]*composing/);
    assert.match(source, /onClickCapture[=:]\s*(?:{)?guardToolbarClick/);
  }
  assert.match(composerToolbar, /const ready = props\.sendable && !props\.pending;/);
  assert.match(composerToolbar, /const canInsert = props\.canInsert;/);
  assert.match(
    await read("./usePromptToolbarCommands.ts"),
    /when: \(\) => !desktopCompositionActive\(\)/,
  );
  assert.match(draftToolbar, /when: \(\) =>\s*!desktopCompositionActive\(\)/);

  const click = () => {
    let prevented = false;
    let stopped = false;
    guardToolbarClick({
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      },
    });
    return { prevented, stopped };
  };
  try {
    clearNativeCompositionHold();
    clearImeStatus();
    assert.deepEqual(click(), { prevented: false, stopped: false });
    setImeComposing(false);
    assert.deepEqual(click(), { prevented: true, stopped: true });
    setImeComposing(true);
    assert.deepEqual(click(), { prevented: true, stopped: true });
    clearImeStatus();
    assert.deepEqual(click(), { prevented: false, stopped: false });
  } finally {
    clearImeStatus();
    clearNativeCompositionHold();
  }
});

test("fold reads only layout changes, with non-shrinking root-scaled icon geometry", () => {
  assert.match(foldRow, /const layoutSignature = promptLayoutSignature\(specs\)/);
  assert.match(foldRow, /useLayoutEffect\(measure, \[layoutSignature\]\)/);
  assert(!foldRow.includes("useLayoutEffect(measure, [specs])"));
  assert.match(chip, /lineHeight: 0/);
  assert.match(chip, /width: uiSize\(13\.5\)/);
  assert.match(chip, /height: uiSize\(13\.5\)/);
  assert.match(chip, /flexShrink: 0/);
});
