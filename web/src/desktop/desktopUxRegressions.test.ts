import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../../tools/test-assert.ts";

async function readDesktop(relative: string): Promise<string> {
  return await readFile(new URL(relative, import.meta.url), "utf8");
}

test("Review left-truncated paths use BiDi-isolated ReviewPathText", async () => {
  for (
    const file of [
      "./review/DesktopReviewDocument.tsx",
      "./review/ReviewChangesList.tsx",
      "./review/ReviewHistoryList.tsx",
      "./review/ReviewFilesList.tsx",
      "./review/ReviewPullList.tsx",
    ]
  ) {
    const src = await readDesktop(file);
    assertEquals(src.includes('direction: "rtl"'), false);
    assert(src.includes("ReviewPathText"));
  }
  const helper = await readDesktop("./review/ReviewPathText.tsx");
  assert(helper.includes('component="bdi"'));
  assert(helper.includes('dir="ltr"'));
});

test("DesktopTabStrip and Review components use HintTooltip instead of native title attributes", async () => {
  for (
    const file of [
      "./DesktopTabStrip.tsx",
      "./review/DesktopReviewDocument.tsx",
      "./review/ReviewChangesList.tsx",
      "./review/ReviewHistoryList.tsx",
      "./review/ReviewContextMenu.tsx",
      "./review/ReviewWorktreesList.tsx",
      "./review/ReviewPullList.tsx",
    ]
  ) {
    const src = await readDesktop(file);
    // Strip JSX HintTooltip/Tooltip/Section tags' title props and assert no
    // raw DOM element (Box, Tab, Button, Typography, ListItemButton) carries `title=`.
    const nativeTitle = /<(?:Box|Tab|Button|Typography|ListItemButton)\b[^>]*\btitle=/u;
    assertEquals(nativeTitle.test(src), false);
    assert(src.includes("HintTooltip"));
  }
});

test("ReviewFileTabs prevents middle-click autoscroll and supports wheel scroll", async () => {
  const src = await readDesktop("./review/DesktopReviewDocument.tsx");
  assert(src.includes("if (event.button === 1) event.preventDefault();"));
  assert(src.includes(".MuiTabs-scroller"));
  assertEquals(src.includes("<IconButton"), false);
});

test("Command Palette scrolls selected row into view and supports Ctrl+J/K/N/P and empty state", async () => {
  const src = await readDesktop("./commands/DesktopCommandPalette.tsx");
  const rows = await readDesktop("../ui/workbench/FuzzyPickerCompactRows.tsx");
  assert(src.includes("<CompactFuzzyPicker"));
  assert(rows.includes("scrollIntoView({ block: \"nearest\" })"));
  assert(src.includes('event.code === "KeyJ" || event.code === "KeyN"'));
  assert(src.includes('event.code === "KeyK" || event.code === "KeyP"'));
  assert(rows.includes("data-palette-empty"));
});

test("Shortcuts dialog covers Code Review, leader sequences, and instant filtering", async () => {
  const src = (await readDesktop("./commands/DesktopShortcutsDialog.tsx")) + "\n" + (await readDesktop("./commands/shortcutCatalog.ts")) + "\n" + (await readDesktop("./commands/ShortcutCatalogViews.tsx"));
  assert(src.includes("const CODE_REVIEW:"));
  assert(src.includes("command.shortcut || command.sequence?.length"));
  assert(src.includes("Filter shortcuts"));
});

test("StatusLine preserves high-priority hints at narrow widths and keeps button typography consistent", async () => {
  const src = (await readDesktop("./DesktopStatusLine.tsx")) + "\n" + (await readDesktop("./DesktopStatusLineView.tsx"));
  assert(src.includes('data-status-hint-priority={highPriority ? "high" : "normal"}'));
  assert(src.includes('"@media (max-width: 640px)": { display: "none" }'));
  // Neither Commands nor Shortcuts passes unused `mono`.
  const commandsIdx = src.indexOf('Open the Desktop command palette');
  const shortcutsIdx = src.indexOf('Open the Desktop keyboard shortcut guide');
  assert(commandsIdx > 0 && shortcutsIdx > commandsIdx);
  assertEquals(src.slice(commandsIdx, shortcutsIdx).includes("mono"), false);
});

test("inputVim r command refuses to replace newlines or past-end positions", async () => {
  const src = await readDesktop("./vim/inputVim.ts");
  assert(src.includes('value[pos] === "\\n"'));
  assert(src.includes("pos >= value.length"));
});

test("text editing bypasses reader/list layout scans and prompt recall work", async () => {
  const leader = await readDesktop("./commands/desktopLeaderKeydown.ts");
  assert(leader.includes("(!textEditorOwnsKey || readerTab)"));
  assert(/!textEditorOwnsKey && !scrollNavigation[\s\S]*?items: visibleRegionItems\(region\)/.test(leader));
  const canvas = await readDesktop("./prompt/useWorkbenchBufferState.ts");
  const handler = canvas.slice(canvas.indexOf("export function useWorkbenchCanvasKeys"));
  assert(handler.indexOf("desktopImeOwnsKey(native)") < handler.indexOf("newPrompt.getText()"));
  assert(handler.indexOf('native.key !== "ArrowUp"') < handler.indexOf('document.querySelector(".cm-tooltip-autocomplete")'));
});

test("AppCockpitTopBar sidebar toggle uses ChromeAction with WS keycap and left-oriented glyph, and splitters use Layer T HintTooltip", async () => {
  const topBar = await readDesktop("../app/AppTopBar.tsx");
  const cockpit = topBar.slice(topBar.indexOf("function CockpitTopBarAction"));
  assert(cockpit.includes("<ChromeAction"));
  assert(cockpit.includes("DESKTOP_SHORTCUTS.toggleSessions"));
  assert(cockpit.includes('transform: "scaleX(-1)"'));
  assert(cockpit.includes("nativeTitle={false}"));
  assertEquals(cockpit.includes("<ButtonBase"), false);
  assertEquals(cockpit.includes("UI_RADIUS.inset"), false);

  const splitter = await readDesktop("../ui/workbench/PaneSplitter.tsx");
  assertEquals(/<Box\b[^>]*\btitle=/u.test(splitter), false);
  const stageSplitter = await readDesktop("./tiling/DesktopStageSplitter.tsx");
  assert(stageSplitter.includes("<HintTooltip"));
  assert(stageSplitter.includes("DESKTOP_SHORTCUTS.resize"));

  const navigator = await readDesktop("./sidebar/DesktopNavigator.tsx");
  assert(navigator.includes("data-session-fold={fold.action}"));
  assert(navigator.includes("DESKTOP_WORKSPACE_KEYS.sessionsFold"));

  // Desktop top tabs and session headers must render SessionRailStatus so
  // unfinished delegated tasks (`session.awaiting.delegations > 0`) show a
  // loading ring instead of a static idle green dot.
  for (const rel of [
    "../app/useAppDesktopTabs.tsx",
    "../app/AppTopBar.tsx",
    "../app/AppMainPaneBody.tsx",
    "../SessionDestinationTree.tsx",
  ]) {
    const src = await readDesktop(rel);
    assert(src.includes("<SessionRailStatus"));
    assertEquals(src.includes("<StatusDot"), false);
  }

  const childFold = await readDesktop("../sessions/DesktopSessionChildFold.tsx");
  assert(childFold.includes('placement="right"'));
});


test("Sessions normal row actions belong to joined Peek, not an exterior compact dock", async () => {
  for (const rel of [
    "../sessions/DesktopSidebarRowChrome.tsx",
    "../sessions/DesktopSidebarFolderActions.tsx",
    "../sessions/SidebarSessionPeekCard.tsx",
  ]) {
    const src = await readDesktop(rel);
    assert(src.includes("<SidebarPeek"));
    assert(!/<ContextDock\b/u.test(src));
  }
  const card = await readDesktop("../sessions/SidebarPeekCard.tsx");
  assert(card.includes('position: "fixed"'));
  assert(card.includes("data-sidebar-peek-footer"));
  assert(card.includes('pointerEvents: "none"'));
  const row = await readDesktop("../sessions/sessionListRowStyles.ts");
  assert(row.includes('transition: "none !important"'));
});
