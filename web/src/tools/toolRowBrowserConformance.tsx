import { Box, CssBaseline } from "@mui/material";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { verifyRowCenter } from "./rowCenterBrowserAssertions";
import { BrowserProductTheme } from "../browserProductTheme";
import { TranscriptRowsList } from "../transcript/TranscriptContent";
import type { RenderItem } from "../derive";
import { longQuery, matrixReadPrograms } from "./matrixRowFixtures";
import { isReaderRow, messageRow, READER_ROWS } from "../desktop/reader/readerDomHelpers";

type Tool = Extract<RenderItem, { kind: "tool" }>;
function call(
  index: number,
  toolName: string,
  toolKind: string,
  title: string,
  rawInput: unknown,
  content?: unknown,
  status = "completed",
): Tool {
  return {
    kind: "tool",
    key: String(index),
    id: String(index),
    toolName,
    toolKind,
    title,
    rawInput,
    content,
    status,
  };
}
const calls = [
  call(
    1,
    "mcp__matrix__matrix_execute",
    "other",
    "Execute",
    {
      action: "control.apply",
      arguments: {
        name: "sessions.delegate",
        input: { title: "Review transcript density", preset: "sol-max" },
      },
    },
    { structuredContent: { status: "accepted", session_id: "sess-9f74abcdefghij" } },
  ),
  call(2, "mcp__matrix__matrix_read", "other", "Read", { help: "index" }),
  call(
    3,
    "mcp__matrix__matrix_read",
    "other",
    "Read",
    { code: "return await matrix.sessions.list()" },
    { structuredContent: { hits: Array(12).fill(1) } },
  ),
  call(
    4,
    "Bash",
    "execute",
    "Run tests",
    { command: "set -e\ncd web\nbun run typecheck && bun run lint" },
    { exit_code: 0 },
  ),
  call(
    5,
    "Read",
    "read",
    "Read /project/web/src/tools/presentation.ts",
    { path: "/project/web/src/tools/presentation.ts", offset: 18, limit: 50 },
    { text: Array(50).fill("line").join("\n") },
  ),
  call(
    6,
    "Edit",
    "edit",
    "Edit /project/web/src/TranscriptItems.tsx",
    { path: "/project/web/src/TranscriptItems.tsx" },
    [{ type: "diff", oldText: "const old = 1;", newText: "const next = 2;\nconst other = 3;" }],
  ),
  call(
    7,
    "Grep",
    "search",
    "Search: ToolCard",
    { pattern: "ToolCard|ToolStatusSlot", path: "web/src" },
    { hits: Array(8).fill(1) },
  ),
  call(
    8,
    "mcp__zion__memory_search",
    "other",
    "Memory search",
    { query: "transcript row density" },
    { hits: Array(5).fill(1) },
  ),
  call(
    9,
    "WebFetch",
    "fetch",
    "Fetch docs",
    { url: "https://example.com/docs/agent-api#tools" },
    { byte_count: 4532 },
  ),
  call(
    10,
    "mcp__docs__lookup",
    "other",
    "Lookup",
    { query: "MCP tool result", limit: 5 },
    undefined,
    "interrupted",
  ),
  call(
    11,
    "Bash",
    "execute",
    "Run check",
    { command: "bun run check" },
    [{ type: "raw_output", text: "Exit code: 1\nerror: missing workspace dependency" }],
    "failed",
  ),
  call(
    12,
    "mcp__matrix__matrix_execute",
    "other",
    "Start call",
    { action: "calls.start", arguments: { title: "Check row layout", preset: "sol-max" } },
    undefined,
    "in_progress",
  ),
];

// The exact shape of the reported repeated run, plus a long ordinary MCP
// query. Only one child is made adverse to test its independent visibility.
const repeatedCalls = [
  ...matrixReadPrograms.map((code, index) =>
    call(21 + index, "mcp__matrix__matrix_read", "other", "matrix: matrix_read",
      { code, timeout_ms: 40_000 },
      index === 4 ? { message: "Session event not found" } : undefined,
      index === 4 ? "failed" : "completed")),
  call(30, "mcp__matrix__matrix_execute", "other", "matrix: matrix_execute", {
    action: "control.apply",
    arguments: { name: "sessions.delegate", input: { title: "T17: Background dock", preset: "sol-max" } },
  }),
  call(31, "mcp__matrix__matrix_read", "other", "matrix: matrix_read", { help: "calls.start" }),
  call(32, "mcp__docs__lookup", "other", "Lookup", { query: longQuery }),
  call(33, "Bash", "execute", "Run", { command: "git status -sb && git log -1 --oneline" }),
];

// Check actual row paint, including the perimeter at every edge, rather
// than only the standalone toolBreath style object.
function verifyAdverseRows(scroller: HTMLElement) {
  const check = (condition: unknown, message: string) => {
    if (!condition) throw new Error(message);
  };
  const probe = document.createElement("span");
  scroller.append(probe);
  const color = (token: string) => {
    probe.style.color = `var(--cb-status-${token})`;
    return getComputedStyle(probe).color;
  };
  try {
    for (const [status, tone, glyph] of [
      ["failed", "error", "ErrorRounded"],
      ["interrupted", "warning", "WarningRounded"],
    ] as const) {
      const row = scroller.querySelector<HTMLElement>(`[data-tool-status="${status}"]`)!;
      check(row, `missing ${status} row in run`);
      const style = getComputedStyle(row);
      check(style.backgroundColor === color(`${tone}-bg`), `${status} row lost semantic tint`);
      for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
        check(
          style[`border${side}Width`] === "1px" &&
            style[`border${side}Color`] === color(`${tone}-border`),
          `${status} row lost ${side} perimeter`,
        );
      }
      const icon = row.querySelector(`[data-tool-status-glyph="${status}"]`)!;
      check(icon?.getAttribute("data-testid") === `${glyph}Icon`, `${status} glyph is not filled`);
      check(
        getComputedStyle(icon).color === color(`${tone}-fg`),
        `${status} glyph lost semantic ink`,
      );
      check(
        getComputedStyle(row.querySelector("[data-tool-args]")!).color === color(`${tone}-fg`),
        `${status} summary lost semantic ink`,
      );
    }
    const error = scroller.querySelector("[data-tool-error]")!;
    check(
      getComputedStyle(error).color === color("error-fg"),
      "failed diagnostic lost semantic ink",
    );
    for (const row of scroller.querySelectorAll<HTMLElement>(
      '[data-tool-status="completed"], [data-tool-status="in_progress"]',
    )) {
      const style = getComputedStyle(row);
      check(
        style.borderTopWidth === "1px" && style.borderTopColor === "rgba(0, 0, 0, 0)",
        "neutral or running row must reserve the same invisible perimeter",
      );
    }
  } finally {
    probe.remove();
  }
}

export function mountToolDensityFixture() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const rootStyle = document.documentElement.style;
  const originalFontSize = rootStyle.fontSize;
  const originalUnit = rootStyle.getPropertyValue("--cowboy-ui-unit");
  const dispose = () => {
    flushSync(() => root.unmount());
    host.remove();
    rootStyle.fontSize = originalFontSize;
    if (originalUnit) rootStyle.setProperty("--cowboy-ui-unit", originalUnit);
    else rootStyle.removeProperty("--cowboy-ui-unit");
  };
  let opened = "";
  const openTool = (key: string) => { opened = key; };
  const render = (
    desktop: boolean, rootPx: number, width: number,
    mountedItems: RenderItem[] = calls, selectedToolKey: string | null = null,
    bounded = false,
  ) => {
    document.documentElement.style.fontSize = `${rootPx}px`;
    document.documentElement.style.setProperty("--cowboy-ui-unit", `${rootPx}px`);
    flushSync(() =>
      root.render(
        <BrowserProductTheme>
          <CssBaseline />
          <Box sx={{ width: "100%", maxWidth: width, mx: "auto", p: 2, typography: "body1" }}>
            <Box sx={{ mb: 1 }}>Checking the transcript's compact tool run.</Box>
            <Box
              data-desktop-transcript-scroller
              data-density-scroller
              sx={{ display: "flex", flexDirection: "column-reverse", ...(bounded && { height: 180, overflowY: "auto", "& > *": { flex: "0 0 auto" } }) }}
            >
              <TranscriptRowsList
                sessionId="density-fixture"
                status="busy"
                provider="codex"
                desktopNavigation={desktop}
                mountedItems={mountedItems}
                streamingRowKey={null}
                previewLinksRowKey={null}
                locatedToolKey={null}
                selectedToolKey={selectedToolKey}
                openTool={openTool}
                background={{
                  items: calls,
                  tasks: [],
                  byKey: new Map(),
                  calls: [],
                  callsObservedAt: null,
                  callsError: null,
                  refreshCalls: () => {},
                  unresolvedCalls: new Set(),
                  backgroundActivity: 0,
                }}
                taskStops={new Map()}
                desktopForkPoints={undefined}
              />
            </Box>
            <Box sx={{ mt: 1 }}>The tool calls remain individually inspectable.</Box>
          </Box>
        </BrowserProductTheme>,
      ),
    );
  };
  function verifyCenters() {
    for (const row of host.querySelectorAll("[data-tool-status]")) {
      verifyRowCenter(row, "[data-tool-status-glyph]");
      verifyRowCenter(row, '[data-testid="ExpandMoreIcon"]');
    }
  }
  function measure(desktop: boolean, rootPx: number) {
    const scroller = host.querySelector<HTMLElement>("[data-density-scroller]")!;
    const rows = [...scroller.querySelectorAll<HTMLElement>("[data-key]")];
    const height = scroller.getBoundingClientRect().height;
    const check = (condition: unknown, message: string) => {
      if (!condition) throw new Error(message);
    };
    check(
      rows.length === 12 && scroller.children.length === 1,
      "run must share one container with 12 rows",
    );
    check(
      Math.abs(rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0) - height) < 1,
      "group height must be the sum of individual recycled-row heights",
    );
    check(
      rows.every((row) => row.querySelector("[data-transcript-focus-surface]")),
      "every row retains its own focus surface",
    );
    check(
      rows.every((row) => row.getBoundingClientRect().width <= scroller.clientWidth + 1),
      "row width overflow",
    );
    const statusRight = rows.map(
      (row) => row.querySelector("[data-tool-status-slot]")!.getBoundingClientRect().right,
    );
    check(
      statusRight.every((right) => Math.abs(right - statusRight[0]!) < 1),
      "status slots do not align",
    );
    verifyAdverseRows(scroller);
    verifyCenters();
    const error = rows.find((row) => row.dataset.key === "11")!.querySelector("[data-tool-error]")!;
    check(
      error.textContent?.includes("missing workspace dependency"),
      "missing failed diagnostic line",
    );
    const read = rows.find((row) => row.dataset.key === "5")!;
    const readHeight = read.querySelector("[data-tool-status]")!.getBoundingClientRect().height;
    check(
      desktop ? Math.abs(readHeight - (30 * rootPx) / 10.4) < 2 : readHeight >= 44,
      `unexpected row height ${readHeight}`,
    );
    const interruptedHeight = rows
      .find((row) => row.dataset.key === "10")!
      .querySelector("[data-tool-status]")!
      .getBoundingClientRect().height;
    check(
      Math.abs(interruptedHeight - readHeight) < 1,
      "interrupted perimeter changed ordinary row height",
    );
    check(
      read.querySelector("[data-tool-result]")?.textContent === "50 lines",
      "read result missing",
    );
    check(
      rows[0]!.querySelector("[data-tool-args]")?.textContent?.includes("Check row layout"),
      "running arguments missing",
    );
    if (desktop) {
      const result = read.querySelector("[data-tool-result]")!;
      check(
        (getComputedStyle(result).display === "none") === scroller.clientWidth <= 40 * rootPx,
        "result should yield only at narrow desktop widths",
      );
      check(
        scroller.querySelectorAll(READER_ROWS).length === 12 &&
          messageRow(host, "5") === read &&
          isReaderRow(read, scroller),
        "reader cannot individually address a grouped row",
      );
      opened = "";
      const action = read.querySelector<HTMLElement>("[data-desktop-item-action]")!;
      action.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      check(opened === "5", "Enter did not open the intended tool");
    }
    // Measured on 14a7715d6, including the narrow Desktop shell wrapping
    // at a 358px scroller (the original T9 runner's narrow scenario).
    const baselineHeight = desktop
      ? 11 + ((scroller.clientWidth <= 40 * rootPx ? 476.03125 : 472.078125) - 11) * rootPx / 13
      : 625.1875;
    check(height <= baselineHeight + 1, `T9 mixed-run density regressed: ${height}px vs ${baselineHeight}px`);
    return { height, readHeight, rowCount: rows.length, rowsPer1080: rows.length * 1080 / height };
  }
  function measureRepeatedTools(desktop: boolean, rootPx: number) {
    verifyCenters();
    const check = (condition: unknown, message: string) => {
      if (!condition) throw new Error(message);
    };
    const scroller = host.querySelector<HTMLElement>("[data-density-scroller]")!;
    const rows = [...scroller.querySelectorAll<HTMLElement>("[data-key]")];
    const height = scroller.getBoundingClientRect().height;
    const grouped = rows.filter((row) => Number(row.dataset.key) >= 21 && Number(row.dataset.key) <= 29);
    const heading = scroller.querySelectorAll<HTMLElement>("[data-tool-group-header]");
    check(
      heading.length === 1 && heading[0]?.dataset.toolGroupCount === "9" &&
        heading[0].textContent?.includes(desktop ? "Matrix read ×9" : "Matrix read·9 calls") && heading[0].textContent?.includes("1 failed") &&
        heading[0].textContent?.includes("8 ok"),
      "nine adjacent Matrix reads must share one truthful group heading",
    );
    const headerLabel = heading[0]!.querySelector<HTMLElement>("span:not([aria-hidden])")!;
    const countLabel = heading[0]!.querySelector<HTMLElement>("[data-tool-group-count-label]")!;
    check(headerLabel.scrollWidth <= headerLabel.clientWidth + 1 && countLabel.getBoundingClientRect().width > 0,
      "group title/count were clipped despite available space");
    check(heading[0]!.closest("[data-key]")?.getAttribute("data-key") === "21", "group header must belong to the first chronological row");
    check(!heading[0]!.matches("[data-desktop-item], [tabindex], [role=button]"), "heading became a keyboard target");
    check(grouped.length === 9 && rows.length === 13, "group absorbed individual calls");
    check(grouped.every(row => !row.querySelector("[data-tool-title]")), "group repeats tool titles");
    check(Math.abs(rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0) - height) < 1,
      "group heading height is not owned by a recycled row");
    const failed = rows.find(row => row.dataset.key === "25")!;
    const error = failed.querySelector<HTMLElement>("[data-tool-error]")!;
    const failedCard = failed.querySelector<HTMLElement>('[data-tool-status="failed"]')!;
    check(failedCard && failedCard.querySelector('[data-tool-status-glyph="failed"]') &&
      error.textContent?.includes("Session event not found") && error.getBoundingClientRect().height > 0,
      "failed child or diagnostic was hidden by grouping");
    check(getComputedStyle(failedCard).borderTopWidth === "1px" &&
      getComputedStyle(failed.querySelector("[data-tool-args]")!).color === getComputedStyle(error).color,
      "failed child lost semantic treatment");

    const longRow = rows.find(row => row.dataset.key === "32")!;
    const longArgs = longRow.querySelector<HTMLElement>("[data-tool-args]")!;
    const text = longArgs.querySelector<HTMLElement>("span")!;
    const slot = longRow.querySelector<HTMLElement>("[data-tool-status-slot]")!;
    const gap = slot.getBoundingClientRect().left - text.getBoundingClientRect().right;
    check(text.textContent === `query=${longQuery}`, "ordinary arguments were truncated in JavaScript");
    check(text.scrollWidth > text.clientWidth && getComputedStyle(text).textOverflow === "ellipsis",
      "long arguments must visually ellipsize at the available width");
    check(gap >= 0 && gap < rootPx * 2,
      `long argument did not use available space before the status column (gap ${gap}px)`);
    const title = longRow.querySelector<HTMLElement>("[data-tool-title]")!;
    const titleSize = Number.parseFloat(getComputedStyle(title).fontSize);
    const argsSize = Number.parseFloat(getComputedStyle(longArgs).fontSize);
    check(Math.abs(argsSize / titleSize - 0.92) < 0.02, "title/mono optical size pairing drifted");
    check(getComputedStyle(longArgs.parentElement!).alignItems === "baseline", "title/args do not share a baseline");

    for (const row of rows) {
      const icon = row.querySelector<HTMLElement>("[data-tool-icon]")!.getBoundingClientRect();
      const args = row.querySelector<HTMLElement>("[data-tool-args]")!;
      const rect = args.getBoundingClientRect();
      check(args.textContent?.trim() && rect.width > 0 && rect.height > 0, "tool-name-only row");
      check(rect.top < icon.bottom && rect.bottom > icon.top, "summary is not on the icon's line");
      if (!desktop) {
        const card = row.querySelector<HTMLElement>("[data-tool-status]")!;
        check(card.getBoundingClientRect().height >= 44 && rect.height <= rootPx * 1.6,
          "touch row lost its target or grew a second argument line");
      }
    }
    check(rows.every(row => row.getBoundingClientRect().width <= scroller.clientWidth + 1), "group row overflows pane");
    if (!desktop) {
      const search = rows.find(row => row.dataset.key === "26")!.querySelector<HTMLElement>("[data-tool-args]")!;
      check(search.textContent?.startsWith('sessions.search "code 127"'), "touch summary must prioritize the distinguishing query");
    }
    if (desktop) {
      check(scroller.querySelectorAll(READER_ROWS).length === rows.length && grouped.every(row =>
        messageRow(host, row.dataset.key!) === row && isReaderRow(row, scroller)),
        "reader lost a group child");
      opened = "";
      failed.querySelector<HTMLElement>("[data-desktop-item-action]")!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      check(opened === "25", "Enter opened a group instead of the failed child");
    }
    // T9 pre-change fixture at root 13: 510.56px Desktop / 657.97px
    // Mobile. Keep the heading in the density budget, not just the children.
    check(height <= (desktop ? 511 : 659), `repeated row density regressed: ${height}px`);
    return {
      height, rowCount: rows.length, groupedCount: grouped.length, groupHeaders: heading.length,
      rowsPer1080: rows.length * 1080 / height, argsWidth: text.getBoundingClientRect().width,
      argsScrollWidth: text.scrollWidth, gap, titleSize, argsSize,
    };
  }
  function verifyStreamingToolRuns(desktop: boolean, counter?: {
    start(): void;
    stop(): { renders: Record<string, number> };
  }) {
    const check = (condition: unknown, message: string) => {
      if (!condition) throw new Error(message);
    };
    const separator = (key: string): RenderItem => ({ kind: "cleared", key, at: 0 });
    const history: RenderItem[] = [...calls.slice(0, 8), separator("divider"), ...calls.slice(8, 11), separator("tail-divider")];
    let tail = calls[11]!;
    const update = (items: RenderItem[], selected: string | null = null) =>
      render(desktop, 13, desktop ? 900 : 390, items, selected, true);
    update([...history, tail]);
    const scroller = host.querySelector<HTMLElement>("[data-density-scroller]")!;
    const rows = [...scroller.querySelectorAll<HTMLElement>("[data-key]")];
    const wrappers = [...scroller.querySelectorAll("[data-transcript-tool-run]")];
    const anchor = scroller.querySelector<HTMLElement>('[data-key="9"]')!;
    scroller.scrollTop = -100;
    check(scroller.scrollTop < 0, "fixture must be scrolled away from the tail");
    const anchorTop = anchor.getBoundingClientRect().top;
    // Prime the Lab Fiber observer with a no-op commit: flags from the
    // initial mount otherwise appear as new work in its first sample.
    counter?.start();
    update([...history, tail]);
    counter?.start();
    for (let i = 0; i < 30; i++) {
      tail = { ...tail, title: `Tail ${i}` };
      update([...history, tail]);
    }
    const counts = counter?.stop().renders;
    if (counts) {
      check(counts.ToolRunCard === 30,
        `[ci-count] ToolRunCard=${counts.ToolRunCard}; expected 30 tail cards`);
    }
    check(rows.every((row, i) => scroller.querySelectorAll("[data-key]")[i] === row),
      "streaming replaced existing row nodes");
    check(wrappers.every((wrapper, i) => scroller.querySelectorAll("[data-transcript-tool-run]")[i] === wrapper),
      "streaming replaced existing run nodes");
    const older = { ...calls[0]!, key: "older", id: "older" };
    counter?.start();
    update([older, separator("older-divider"), ...history, tail]);
    const prependRenders = counter?.stop().renders.ToolRunCard;
    if (counter) check(prependRenders === 1, "prepend must render only the inserted run");
    check(scroller.querySelector('[data-key="older"]'), "prepend did not mount the new run");
    check(rows.every((row, i) => scroller.querySelectorAll("[data-key]")[i] === row),
      "prepend changed existing newest-first DOM order or row identity");
    check(Math.abs(anchor.getBoundingClientRect().top - anchorTop) < 1,
      "prepend moved the reading anchor");
    update([older, separator("older-divider"), ...history, { ...tail, status: "failed" }], "9");
    check(anchor.querySelector('[aria-expanded="true"]'), "historical selection did not update");
    check(scroller.querySelector('[data-key="12"] [data-tool-status="failed"]'),
      "tail completion did not update");
    return { historicalRuns: wrappers.length - 1, anchorTop, scrollTop: scroller.scrollTop, runRenders: counts?.ToolRunCard, prependRenders };
  }
  function verifyGroupedStreaming(desktop: boolean, counter: {
    start(): void;
    stop(): { renders: Record<string, number> };
  }) {
    const check = (condition: unknown, message: string) => {
      if (!condition) throw new Error(message);
    };
    const history = repeatedCalls.slice(0, 8).map(item => ({ ...item, status: "completed", content: undefined }));
    let tail = { ...repeatedCalls[8]!, status: "in_progress" };
    const update = (items: Tool[]) => render(desktop, 13, desktop ? 900 : 390, items);
    update([...history, tail]);
    const scroller = host.querySelector<HTMLElement>("[data-density-scroller]")!;
    const initialRows = [...scroller.querySelectorAll<HTMLElement>("[data-key]")];
    const header = () => scroller.querySelector<HTMLElement>("[data-tool-group-header]")!;
    check(header().textContent?.includes("1 running"), "active child missing from group outcome");
    counter.start();
    update([...history, tail]);
    counter.start();
    for (let i = 0; i < 30; i++) {
      tail = { ...tail, content: { text: `progress ${i}` } };
      update([...history, tail]);
    }
    const counts = counter.stop().renders;
    check(counts.TranscriptToolRow === 30,
      `[ci-count] TranscriptToolRow=${counts.TranscriptToolRow}; expected only 30 tail rows`);
    const next: Tool = { ...tail, key: "new-tail", id: "new-tail", status: "failed", content: { message: "read failed" } };
    update([...history, { ...tail, status: "completed" }, next]);
    check(header().dataset.toolGroupCount === "10" && header().textContent?.includes("1 failed"),
      "growing group did not update its aggregate");
    check(initialRows.every(row => scroller.querySelector(`[data-key="${row.dataset.key}"]`) === row),
      "growing or completing same-tool group replaced historical child nodes");
    check(scroller.querySelector('[data-key="new-tail"] [data-tool-status="failed"]'),
      "group absorbed newly failed child");
    return { tailRenders: counts.TranscriptToolRow, groupCount: header().dataset.toolGroupCount };
  }
  return { render, measure, verifyCenters, verifyStreamingToolRuns, measureRepeatedTools, verifyGroupedStreaming, dispose,
    renderRepeatedTools: (desktop: boolean, rootPx: number, width: number) => render(desktop, rootPx, width, repeatedCalls),
  };
}


// The pinned-engine loopback runner exercises the same production theme and
// DOM geometry as the CDP screenshot fixture (no DevTools/profile needed).
export function runToolRowBrowserConformance(): string[] {
  const fixture = mountToolDensityFixture();
  try {
    for (const desktop of [true, false]) {
      const width = desktop ? 700 : 390;
      fixture.render(desktop, 13, width);
      fixture.measure(desktop, 13);
      for (const rootPx of [10.4, 15.6, 26]) {
        fixture.render(desktop, rootPx, width);
        fixture.verifyCenters();
      }
      fixture.renderRepeatedTools(desktop, 13, width);
      fixture.measureRepeatedTools(desktop, 13);
      fixture.verifyStreamingToolRuns(desktop);
    }
    return [
      "T9 mixed-run density, stable per-row status and errors",
      "same-identity heading, CSS width-driven ellipsis, paired type and touch summary",
      "streamed tail, independent focus and recycled row anchors",
    ];
  } finally {
    fixture.dispose();
  }
}
