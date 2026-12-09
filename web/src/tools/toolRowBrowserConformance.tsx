import { Box, CssBaseline } from "@mui/material";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { BrowserProductTheme } from "../browserProductTheme";
import { TranscriptRowsList } from "../transcript/TranscriptContent";
import type { RenderItem } from "../derive";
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
  let opened = "";
  const render = (desktop: boolean, rootPx: number, width: number) => {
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
              sx={{ display: "flex", flexDirection: "column-reverse" }}
            >
              <TranscriptRowsList
                sessionId="density-fixture"
                status="busy"
                provider="codex"
                desktopNavigation={desktop}
                mountedItems={calls}
                streamingRowKey={null}
                previewLinksRowKey={null}
                locatedToolKey={null}
                selectedToolKey={null}
                openTool={(key) => {
                  opened = key;
                }}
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
    return { height, readHeight, rowCount: rows.length };
  }
  return { render, measure };
}
