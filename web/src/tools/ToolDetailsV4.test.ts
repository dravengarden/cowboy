import { test } from "bun:test";
import { ThemeProvider } from "@mui/material";
import { createElement as h, createRef, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assert, assertEquals } from "../../../tools/test-assert.ts";
import { createCowboyTheme } from "../theme";
import { resolvedTheme, themeForAppearance } from "../ui/themes/registry";
import { LineLayoutControl, ToolInspectorDesktopLayout } from "./ToolLineLayoutControl";
import { ToolDetailsDesktopDialog } from "./ToolDetailsDesktopDialog";
import { ToolDetailsFormatBody, ToolDetailsHistoryRail } from "./ToolDetailsPanels";
import type { ToolItem, ToolRun } from "./runs";

const noop = () => {};
const tool = (key: string, status: string): ToolItem => ({
  kind: "tool",
  key,
  id: key,
  status,
  toolKind: "execute",
  toolName: "Bash",
  title: "Inspect files",
  rawInput: { command: "git status" },
  content: [{ type: "content", content: { type: "text", text: "ok" } }],
});
const items = [tool("first", "completed"), tool("second", "failed"), tool("third", "in_progress")];
const runs: ToolRun[] = items.map((item) => ({ key: item.key, server: null, tools: [item] }));
const rail = () =>
  h(ToolDetailsHistoryRail, {
    historyRef: createRef<HTMLElement>(),
    runs,
    runIndex: 1,
    provider: "codex",
    historyComplete: false,
    onSelect: noop,
  });
const render = (element: ReactElement, mode: "light" | "dark" = "light"): string =>
  renderToStaticMarkup(
    h(
      ThemeProvider,
      { theme: createCowboyTheme(resolvedTheme(themeForAppearance(mode))) },
      element,
    ),
  );
const markupOnly = (html: string) => html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, "");

function renderDialog(quote = false, rawOnly = false, navigationPrefixArmed = false): string {
  return render(
    h(ToolDetailsDesktopDialog, {
      dialogRootRef: createRef<HTMLDivElement>(),
      heading: "Inspect files",
      providerLabel: "Codex",
      runIndex: 1,
      runsLength: 3,
      historyComplete: false,
      runTitle: null,
      rawOnly,
      navigationPrefixArmed,
      desktopHistory: rail(),
      details: h("div", {}, "Tool content"),
      onPreviousRun: noop,
      onNextRun: noop,
      onLocate: noop,
      onQuoteToPrompt: quote ? noop : undefined,
      onClose: noop,
    }),
  );
}

test("Desktop tool inspector uses the v4 workspace layer and independent history/detail panes", () => {
  const html = renderDialog();
  assert(html.includes('data-ui-modal-layer="true"'));
  assert(html.includes('data-ui-overlay="inspector"'));
  assert(html.includes('data-ui-overlay-surface="desktop"'));
  assert(html.includes('data-ui-overlay-size="workspace"'));
  assert(html.includes('data-desktop-modal-keys="own"'));
  assert(html.includes('data-ui-inspector-rail="true"'));
  assert(html.includes("data-ui-inspector-canvas"));
  assert(html.includes("calc(100vw - 48px)") && html.includes("calc(100dvh - 48px)"));
  assert(/grid-template-columns:min\(248px,\s*34%\) minmax\(0,\s*1fr\)/.test(html));
  assert(!html.includes("MuiDialog-paper"));
  assert(markupOnly(html).includes("Codex · Tool 2 of 3+"));
});

test("Desktop inspector gives each action shortcut one home and keeps the optional quote action conditional", () => {
  for (const quote of [false, true]) {
    const markup = markupOnly(renderDialog(quote));
    const keys = [...markup.matchAll(/<kbd\b[^>]*aria-label="([^"]+)"/g)].map((match) => match[1]);
    for (const key of ["j", "k", "Esc", "↵"]) {
      assertEquals(keys.filter((value) => value === key).length, 1, `single ${key} keycap`);
    }
    assertEquals(keys.filter((value) => value === "q").length, quote ? 1 : 0);
    assertEquals(markup.includes("Quote to Prompt"), quote);
    for (const [label, key] of [
      ["Previous tool run", "k"],
      ["Next tool run", "j"],
      ["Locate tool in transcript", "↵"],
    ]) {
      const button = [...markup.matchAll(/<button\b[\s\S]*?<\/button>/g)].find(([tag]) =>
        tag.includes(`aria-label="${label}"`),
      )?.[0];
      assert(button?.includes(`aria-label="${key}"`), `${key} belongs to ${label}`);
    }
    assert(keys.includes("gg / G"));
  }
  assert(!markupOnly(renderDialog(false, true)).includes('aria-label="h / l / r"'));
  assert(markupOnly(renderDialog(false, false, true)).includes("Oldest run (prefix armed)"));
});

test("the selected history row has the semantic lavender inset and distinct status marks in both themes", () => {
  for (const mode of ["light", "dark"] as const) {
    const html = render(rail(), mode);
    const markup = markupOnly(html);
    const rows = [
      ...markup.matchAll(/<button\b[^>]*data-ui-inspector-tool-row="[^"]+"[^>]*>/g),
    ].map(([tag]) => tag);
    assertEquals(rows.length, 3);
    assert(!rows[0]!.includes('aria-current="step"'));
    const selected = rows[1]!;
    assert(selected.includes('aria-current="step"'));
    assert(selected.includes('data-ui-inspector-selected="true"'));
    const styleClass = selected.match(/\b(css-[^"\s]+)/)?.[1];
    assert(styleClass, "selected row has a generated style");
    const rule = html.match(new RegExp(`\\.${styleClass}\\{([^{}]*)\\}`))?.[1];
    assert(rule?.includes("background-color:var(--cb-accent-bg)"));
    assert(rule?.includes("border:1px solid var(--cb-accent-border)"));
    assert(rule?.includes("border-radius:4px"));
    assert(markup.includes("CheckCircleOutlineOutlinedIcon"));
    assert(markup.includes("ErrorOutlineOutlinedIcon"));
    assert(markup.includes("HourglassEmptyOutlinedIcon"));
    assert(markup.includes('aria-label="Done"'));
    assert(markup.includes('aria-label="Failed"'));
    assert(markup.includes('aria-label="Doing"'));
    assert(markup.includes("Tools (3+)"));
    assert(markup.includes('data-shell-preview="true"'));
  }
});

test("the v4 canvas is Desktop-only; Mobile retains its existing view selector and loading body", () => {
  for (const desktop of [true, false]) {
    const item = items[0]!;
    const html = render(
      h(ToolDetailsFormatBody, {
        item,
        ctx: {
          provider: "codex",
          toolName: "Bash",
          kind: "execute",
          title: item.title,
          rawInput: { command: "git status" },
          content: item.content,
          running: false,
          status: item.status,
        },
        raw: true,
        rawOnly: false,
        running: false,
        desktop,
        detailReady: false,
        provider: "codex",
        onToggleRaw: noop,
      }),
    );
    const markup = markupOnly(html);
    assertEquals(markup.includes('data-ui-tool-detail="first"'), desktop);
    assertEquals(markup.includes('aria-label="Copy tool payload"'), desktop);
    assert(markup.includes('aria-label="Tool detail view"'));
    assert(markup.includes(">Formatted</button>"));
    assert(markup.includes(">Raw</button>"));
    assert(markup.includes('aria-label="Loading tool details"'));
    if (!desktop) {
      assert(html.includes("min-height:32px"), "Mobile retains the original view segment size");
    }
  }
});

test("Desktop inspector keeps Scroll and Wrap visible even on a touch-capable display, without changing Mobile", () => {
  const theme = createCowboyTheme(resolvedTheme(themeForAppearance("light")));
  theme.components = {
    ...theme.components,
    MuiUseMediaQuery: { defaultProps: { ssrMatchMedia: () => ({ matches: true }) } },
  };
  const paint = (desktop: boolean) =>
    markupOnly(
      renderToStaticMarkup(
        h(
          ThemeProvider,
          { theme },
          h(
            ToolInspectorDesktopLayout.Provider,
            { value: desktop },
            h(LineLayoutControl, { wrapped: false, onChange: noop, label: "Command line layout" }),
          ),
        ),
      ),
    );
  const desktop = paint(true);
  assert(desktop.includes('role="group"') && desktop.includes('aria-label="Command line layout"'));
  assert(desktop.includes(">Scroll</button>") && desktop.includes(">Wrap</button>"));
  const mobile = paint(false);
  assert(mobile.includes('aria-label="Command line layout: wrap long lines"'));
  assert(!mobile.includes('role="group"') && !mobile.includes(">Wrap</button>"));
});
