/** Actual Desktop tool inspector layout and image output in a real browser. */
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CssBaseline, Paper, Stack } from "@mui/material";
import { BrowserProductTheme } from "./browserProductTheme";
import { DesktopCommandProvider } from "./desktop/commands/DesktopCommandProvider";
import { DesktopWorkspaceProvider } from "./desktop/DesktopWorkspaceController";
import { ToolCard, ToolDetailsBrowser } from "./Transcript";
import { scrollableAncestor } from "./ToolDetailsBrowser";
import { derive, type RenderItem } from "./derive";
import { toolRuns } from "./tools/runs";
import { ToolBody } from "./tools/registry";
import { CodeView } from "./tools/blocks";
import { ToolStatusChip } from "./tools/ToolStatusChip";
import { Markdown } from "./Markdown";
import { checkScrollEdges } from "./scrollEdgesBrowserChecks";

// 1x1 opaque PNG.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readImage(key: string, image: Record<string, string>): RenderItem {
  return {
    key,
    kind: "tool",
    id: key,
    toolKind: "read",
    toolName: "Read",
    status: "completed",
    title: `Read /tmp/${key}.png`,
    rawInput: { file_path: `/tmp/${key}.png` },
    content: [{
      type: "content",
      content: { type: "image", mimeType: "image/png", ...image },
    }],
  };
}

export async function verifyCollapsedShellPreviews(
  container: HTMLElement,
  keepMounted = false,
): Promise<void> {
  const host = document.createElement("div");
  container.append(host);
  const previewRoot = createRoot(host);
  const multiline = [
    "set -e",
    "cd /srv/storage/nvme0/blackpearl/development/worktrees/fix-pwa-signout",
    "git status -sb",
  ].join("\n");
  const veryLong = [
    "set -e",
    "cd /srv/storage/nvme0/blackpearl/development/worktrees/fix-pwa-signout",
    'rg -n "CLOUDFLARE|wrangler|profile|draven" /home/draven/columbus/projects/stormbird/scripts/control-cloudflare.sh | head -n 30',
    "git -C /srv/storage/nvme0/blackpearl/development/worktrees/fix-pwa-signout log -n 5 --stat",
    'echo "done checking deployment and worktree status across all targets and verifying output formatting"',
  ].join("\n");
  const heredoc = "python3 - <<'PY'\nimport json, pathlib\nprint(pathlib.Path('package.json').name)\nPY";
  const wrapped = "/nix/store/sz15z7hh6c2dycdbh1h45shh8bvxda88-bash-interactive-5.3p9/bin/bash -lc 'set -e\n# verify flake output\nnix build .#cowboy-web-release'";
  const makeCard = (
    key: string,
    title: string,
    rawInput: Record<string, unknown>,
    status = "completed",
  ): Extract<RenderItem, { kind: "tool" }> => ({
    key,
    kind: "tool",
    id: key,
    toolKind: "execute",
    toolName: "Run",
    status,
    title,
    rawInput,
  });
  const cases = [
    makeCard("multi", "set -e …", { command: multiline }, "completed"),
    makeCard("long", "set -e …", { command: veryLong }, "failed"),
    makeCard("heredoc", "python3 - <<'PY' …", { command: heredoc }, "interrupted"),
    makeCard("wrapped", "bash -lc …", { command: wrapped }, "in_progress"),
    makeCard("pending", "bun run test", { command: "bun run test" }, "pending"),
    makeCard("short", "git status", { command: "git status" }, "completed"),
    makeCard("cont", "Continue cowboy-agy-e22237c7", { command_id: "cowboy-agy-e22237c7" }, "completed"),
  ];
  try {
    flushSync(() =>
      previewRoot.render(
        <BrowserProductTheme>
          <CssBaseline />
          <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
            <div data-preview-surface="desktop" style={{ width: 960, display: "flex", flexDirection: "column", gap: 8 }}>
              {cases.map((item) => (
                <div key={item.key} data-preview-case={item.key}>
                  <ToolCard item={item} desktop selected={false} onOpen={() => {}} />
                </div>
              ))}
            </div>
            <div data-preview-surface="mobile" style={{ width: 375, display: "flex", flexDirection: "column", gap: 8 }}>
              {cases.map((item) => (
                <div key={item.key} data-preview-case={item.key}>
                  <ToolCard item={item} desktop={false} selected={false} onOpen={() => {}} />
                </div>
              ))}
            </div>
          </div>
        </BrowserProductTheme>,
      )
    );
    await wait(60);
    for (const [surface, maxLines] of [["desktop", 2], ["mobile", 1]] as const) {
      const scope = host.querySelector<HTMLElement>(`[data-preview-surface="${surface}"]`)!;
      const multi = scope.querySelector<HTMLElement>('[data-preview-case="multi"] [data-shell-preview="true"]')!;
      check(multi, `${surface}: multiline shell preview missing`);
      check(multi.dataset.shellPreviewLines === String(maxLines), `${surface}: unexpected line cap ${multi.dataset.shellPreviewLines}`);
      check(multi.textContent?.includes("git status -sb"), `${surface}: multiline preview hid command behind set -e`);
      check(!multi.textContent?.includes("\u200b"), `${surface}: preview leaked zero-width spaces into textContent`);
      check(multi.querySelector('[data-shell-token="command"]'), `${surface}: missing command token`);
      check(multi.querySelector('[data-shell-token="path"] wbr'), `${surface}: path missing <wbr> soft breaks`);
      check(multi.querySelector('[data-shell-token="newline"]'), `${surface}: missing flattened newline marker`);

      const shortEl = scope.querySelector<HTMLElement>('[data-preview-case="short"] [data-shell-preview="true"]')!;
      const lineHeight = Number.parseFloat(getComputedStyle(shortEl).lineHeight);
      const rootPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const previewPx = Number.parseFloat(getComputedStyle(shortEl).fontSize);
      check(Math.abs(previewPx / rootPx - (10.5 / 10.4) * 0.92) < 0.02, `${surface}: command preview did not match the optical sm pairing (${previewPx} vs ${rootPx})`);
      check(shortEl.getBoundingClientRect().height <= lineHeight + 2.5, `${surface}: short command grew beyond one line`);

      // Collapsed ToolCard replaces Done/Doing pills with a unified trailing
      // status icon slot (spinner / done check / error / warning) in fixed
      // geometry so transitions never shift text, while completed cards stay
      // clean neutral paper and running cards keep the single bottom-edge sweep.
      check(scope.querySelectorAll(".MuiChip-root").length === 0, `${surface}: collapsed ToolCard should not spend row width on status pills`);
      const doingPaper = scope.querySelector<HTMLElement>('[data-preview-case="wrapped"] [data-tool-status="in_progress"]')!;
      check(doingPaper, `${surface}: missing data-tool-status=in_progress`);
      const doingAfter = getComputedStyle(doingPaper, "::after");
      check(doingAfter.animationName !== "none", `${surface}: running ToolCard missing bottom-edge sweep animation`);
      check(doingAfter.bottom === "0px" && Number.parseFloat(doingAfter.height) <= 16, `${surface}: running sweep must stay at the bottom edge`);
      const doingSpinner = doingPaper.querySelector<HTMLElement>('[data-tool-status-slot] [data-tool-status-glyph="in_progress"]');
      check(doingSpinner, `${surface}: running ToolCard missing trailing loading spinner`);
      if (surface === "mobile") {
        const spinnerSvg = doingSpinner.querySelector<SVGElement>(".MuiCircularProgress-svg")!;
        const spinnerCircle = doingSpinner.querySelector<SVGElement>(".MuiCircularProgress-circle")!;
        check(getComputedStyle(spinnerSvg).animationName === "none", "mobile: running ToolCard spinner must not rotate on compositor");
        check(getComputedStyle(spinnerCircle).animationName !== "none", "mobile: running ToolCard spinner missing paint-only dash animation");
      }
      check(doingPaper.querySelector('[role="button"]')?.getAttribute("aria-label")?.includes("Doing"), `${surface}: running ToolCard lost accessible Doing label`);
      const pendingPaper = scope.querySelector<HTMLElement>('[data-preview-case="pending"] [data-tool-status="pending"]')!;
      check(pendingPaper, `${surface}: missing data-tool-status=pending`);
      check(getComputedStyle(pendingPaper, "::after").animationName !== "none", `${surface}: pending ToolCard missing bottom-edge sweep animation`);
      const pendingSpinner = pendingPaper.querySelector<HTMLElement>('[data-tool-status-slot] [data-tool-status-glyph="pending"]');
      check(pendingSpinner?.querySelector(".MuiCircularProgress-svg"), `${surface}: pending ToolCard missing trailing loading spinner`);
      check(scope.querySelector('[data-preview-case="long"] [data-tool-status-slot] [data-tool-status-glyph="failed"]'), `${surface}: failed ToolCard missing trailing alert glyph`);
      check(scope.querySelector('[data-preview-case="heredoc"] [data-tool-status-slot] [data-tool-status-glyph="interrupted"]'), `${surface}: interrupted ToolCard missing trailing warning glyph`);
      const donePaper = scope.querySelector<HTMLElement>('[data-preview-case="short"] [data-tool-status="completed"]')!;
      check(donePaper.querySelector('[data-tool-status-slot] [data-tool-status-glyph="completed"]'), `${surface}: completed ToolCard missing trailing done glyph`);
      const doingSlotRect = doingPaper.querySelector<HTMLElement>("[data-tool-status-slot]")!.getBoundingClientRect();
      const doneSlotRect = donePaper.querySelector<HTMLElement>("[data-tool-status-slot]")!.getBoundingClientRect();
      check(Math.abs(doingSlotRect.width - doneSlotRect.width) <= 1, `${surface}: trailing status slot width changed between running and completed`);
      check(!getComputedStyle(donePaper).boxShadow.includes("3px 0px 0px"), `${surface}: completed ToolCard should not draw a left accent bar`);
      check(!getComputedStyle(donePaper).boxShadow.includes("0px 0px 0px 1px"), `${surface}: completed ToolCard should stay borderless without colored outline`);
      check(getComputedStyle(donePaper).backgroundImage === "none", `${surface}: completed ToolCard should stay neutral paper without emerald tint`);
      check(getComputedStyle(doingPaper).backgroundColor !== getComputedStyle(donePaper).backgroundColor, `${surface}: running and completed backgrounds are indistinguishable`);
      check(getComputedStyle(doingPaper).boxShadow !== getComputedStyle(donePaper).boxShadow, `${surface}: running and completed elevations are indistinguishable`);

      const longWrap = scope.querySelector<HTMLElement>('[data-preview-case="long"]')!;
      const longEl = longWrap.querySelector<HTMLElement>('[data-shell-preview="true"]')!;
      const longRect = longEl.getBoundingClientRect();
      check(longRect.height <= lineHeight * maxLines + 3, `${surface}: long command exceeded ${maxLines} lines (${longRect.height}px)`);
      check(longEl.scrollHeight > longEl.clientHeight + 2, `${surface}: long command did not clamp`);
      const iconRect = longWrap.querySelector("svg")!.getBoundingClientRect();
      const iconCenter = iconRect.top + iconRect.height / 2;
      const title = longWrap.querySelector("[data-tool-title]");
      check(surface === "desktop" ? !!title : !title, `${surface}: redundant shell title visibility`);
      const textRect = title?.getBoundingClientRect() ?? longEl.getBoundingClientRect();
      check(Math.abs(iconCenter - (textRect.top + textRect.height / 2)) < 4.5, `${surface}: leading icon drifted from the text line`);

      const heredocEl = scope.querySelector<HTMLElement>('[data-preview-case="heredoc"] [data-shell-token="heredoc"]')!;
      check(heredocEl?.textContent?.includes("import json"), `${surface}: heredoc body missing`);

      const wrappedEl = scope.querySelector<HTMLElement>('[data-preview-case="wrapped"] [data-shell-preview="true"]')!;
      check(!wrappedEl.textContent?.includes("/nix/store/"), `${surface}: failed to unwrap nix bash launcher`);
      check(wrappedEl.querySelector('[data-shell-token="comment"]')?.textContent === "# verify flake output", `${surface}: comment corrupted`);

      const contWrap = scope.querySelector<HTMLElement>('[data-preview-case="cont"]')!;
      check(!contWrap.querySelector("[data-shell-preview]"), `${surface}: Continue row should not shell-highlight`);
      check(contWrap.textContent?.includes("Continue cowboy-agy-e22237c7"), `${surface}: Continue title lost`);
    }
  } finally {
    if (!keepMounted) {
      flushSync(() => previewRoot.unmount());
      host.remove();
    }
  }
}

/** Read the real theme token through CSS, rather than comparing a fixed
 * colour that would break other user-selected appearances. */
function themeColor(name: string): string {
  const probe = document.createElement("div");
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

async function verifyDesktopV4Inspector(
  show: (key: string | null, desktop?: boolean, quote?: boolean) => Promise<void>,
  selectedKeys: string[],
  locatedKeys: string[],
  closedKeys: (string | null)[],
  quotes: string[],
): Promise<void> {
  const dialog = document.querySelector<HTMLElement>(
    "[data-ui-overlay='inspector'][data-ui-overlay-surface='desktop']",
  );
  const rail = dialog?.querySelector<HTMLElement>("[data-ui-inspector-rail]");
  const owner = dialog?.querySelector<HTMLElement>("[data-desktop-modal-keys='own']");
  check(dialog && rail && owner, "Desktop inspector did not mount the v4 workspace shell");
  check(
    dialog.dataset.uiOverlaySize === "workspace" && dialog.closest("[data-ui-modal-layer]"),
    "inspector is not on the workspace modal layer",
  );
  const box = dialog.getBoundingClientRect();
  check(
    Math.abs(box.width - Math.min(1600, window.innerWidth - 48)) < 2,
    `inspector width ${box.width}`,
  );
  check(
    Math.abs(box.height - Math.min(1100, window.innerHeight - 48)) < 2,
    `inspector height ${box.height}`,
  );
  check(
    Math.abs(rail.getBoundingClientRect().width - Math.min(248, owner.clientWidth * 0.34)) < 2,
    "inspector rail width drifted",
  );

  const selected = rail.querySelector<HTMLElement>("[data-ui-inspector-selected='true']");
  check(
    selected && selected.dataset.uiInspectorToolRow === "t35",
    "selected history row identity lost",
  );
  const railScroll = rail.querySelector<HTMLElement>("[data-ui-inspector-rail-scroll]");
  check(railScroll, "history rows lost their scroll pane");
  const selectedBox = selected.getBoundingClientRect();
  const railBox = railScroll.getBoundingClientRect();
  check(selectedBox.top >= railBox.top - 1 && selectedBox.bottom <= railBox.bottom + 1, "selected tool was hidden under the rail header or clipped");
  check(railScroll.scrollWidth <= railScroll.clientWidth, "history rows overflow the scroll pane horizontally");
  const style = getComputedStyle(selected);
  check(
    style.backgroundColor === themeColor("--cb-accent-bg"),
    "selected row lost its accent tint",
  );
  check(
    style.borderTopColor === themeColor("--cb-accent-border") &&
      style.borderTopWidth === "1px" &&
      style.borderRadius === "4px",
    "selected row lost its lavender inset hairline",
  );
  const frame = dialog.querySelector<HTMLElement>("[data-ui-tool-detail='t35']");
  check(
    frame && frame.querySelector("[data-ui-tool-detail-header]"),
    "missing framed detail canvas",
  );
  const frameStyle = getComputedStyle(frame);
  check(
    frameStyle.borderRadius === "8px" &&
      frameStyle.backgroundColor === themeColor("--cb-surface-canvas"),
    "inspector canvas lost its panel surface",
  );
  check(frame.querySelector("[aria-label='Copy tool payload']"), "detail header lost payload copy");
  const command = [...frame.querySelectorAll<HTMLElement>(".MuiTypography-caption")].find(
    (node) => node.textContent === "Command",
  );
  const output = [...frame.querySelectorAll<HTMLElement>(".MuiTypography-caption")].find(
    (node) => node.textContent === "Output",
  );
  check(
    command &&
      output &&
      [command, output].every((label) => getComputedStyle(label).textTransform === "uppercase"),
    "command/output lost compact overlines",
  );
  for (const label of ["Command", "Output"]) {
    const group = frame.querySelector(`[role="group"][aria-label="${label} line layout"]`);
    check(group && [...group.querySelectorAll("button")].map((button) => button.textContent).join(",") === "Scroll,Wrap", `Desktop ${label.toLowerCase()} must retain both line-layout options`);
  }

  const cap = (key: string) => dialog.querySelectorAll(`kbd[aria-label='${key}']`);
  for (const key of ["j", "k", "Esc", "↵"])
    check(cap(key).length === 1, `duplicate inspector keycap: ${key}`);
  check(
    cap("k")[0]?.closest("button")?.getAttribute("aria-label") === "Previous tool run",
    "Prev lost its k control",
  );
  check(
    cap("j")[0]?.closest("button")?.getAttribute("aria-label") === "Next tool run",
    "Next lost its j control",
  );
  check(
    cap("Esc")[0]?.closest("button")?.getAttribute("aria-label")?.includes("Close"),
    "Esc lost its header close control",
  );
  check(cap("q").length === 0, "unsupported quote action was advertised");
  check(owner.contains(document.activeElement), "inspector did not receive initial focus");

  const closes = () => closedKeys.length;
  const press = async (key: string, code: string, init: KeyboardEventInit = {}) => {
    owner.dispatchEvent(
      new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...init }),
    );
    await wait(30);
  };
  const rawButton = () =>
    [...frame.querySelectorAll<HTMLButtonElement>("[aria-label='Tool detail view'] button")].find(
      (button) => button.textContent === "Raw",
    );
  await press("r", "KeyR");
  check(rawButton()?.getAttribute("aria-pressed") === "true", "r did not toggle Raw");
  check(
    frame.querySelector("[data-ui-tool-code-frame='input']") &&
      frame.querySelector("[data-ui-tool-code-frame='output']"),
    "raw input/output frames missing",
  );
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let copied = "";
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => { copied = text; } },
  });
  try {
    frame.querySelector<HTMLButtonElement>("[aria-label='Copy tool payload']")!.click();
    await wait(30);
    const payload = JSON.parse(copied);
    check(payload.input.command.includes("pattern 35") && payload.output[0].content.text === "ok", "header copy lost the Raw envelope");
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
  await press("h", "KeyH");
  check(rawButton()?.getAttribute("aria-pressed") === "false", "h did not select Formatted");
  await press("l", "KeyL");
  check(rawButton()?.getAttribute("aria-pressed") === "true", "l did not select Raw");
  await press("r", "KeyR");
  check(rawButton()?.getAttribute("aria-pressed") === "false", "r did not restore Formatted");
  await press("j", "KeyJ");
  await press("k", "KeyK");
  await press("]", "BracketRight");
  await press("[", "BracketLeft");
  check(selectedKeys.slice(-4).join(",") === "t36,t34,t36,t34", "run navigation bindings changed");
  const popup = document.createElement("div");
  popup.setAttribute("data-ui-exclusive-layer", "");
  popup.setAttribute("role", "menu");
  Object.assign(popup.style, { position: "absolute", width: "32px", height: "32px" });
  owner.append(popup);
  try {
    const selectionCount = selectedKeys.length;
    await press("j", "KeyJ");
    await press("Escape", "Escape");
    check(selectedKeys.length === selectionCount && closes() === 0, "tool inspector intercepted keys from a higher exclusive layer");
  } finally {
    popup.remove();
  }
  await press("g", "KeyG");
  check(dialog.textContent?.includes("prefix armed"), "navigation prefix not shown");
  check(
    cap("Esc")[0]?.getAttribute("data-shortcut-state") === "inactive",
    "close keycap stayed live while g owns Escape",
  );
  await press("Escape", "Escape");
  check(
    closes() === 0 && !dialog.textContent?.includes("prefix armed"),
    "Escape did not cancel the run prefix first",
  );
  await press("g", "KeyG");
  await press("g", "KeyG");
  check(selectedKeys.at(-1) === "t0", "gg did not select the oldest run");
  await press("G", "KeyG", { shiftKey: true });
  check(selectedKeys.at(-1) === "long-shell", "G did not select the latest run");
  await press("Enter", "Enter");
  check(locatedKeys.at(-1) === "t35", "bare Enter did not locate the current tool");
  await press("Escape", "Escape", { isComposing: true });
  check(closes() === 0, "IME Escape dismissed the inspector");
  await press("Escape", "Escape");
  check(closes() === 1, "ordinary Escape did not dismiss exactly once");

  const layer = dialog.closest<HTMLElement>("[data-ui-modal-layer]");
  check(layer, "missing inspector backdrop");
  owner.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  layer.click();
  check(closes() === 1, "drag out of the detail canvas dismissed the inspector");
  layer.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  layer.click();
  check(closes() === 2, "backdrop click did not dismiss");

  await show("t35", true, true);
  check(
    cap("q").length === 1 &&
      cap("q")[0]?.closest("button")?.textContent?.includes("Quote to Prompt"),
    "quote shortcut did not attach to its action",
  );
  await press("q", "KeyQ");
  check(
    quotes.length === 1 &&
      quotes[0]?.includes("[Tool · Bash · completed]") &&
      quotes[0]?.includes("pattern 35"),
    "q lost the current tool citation",
  );
  check(closes() === 3, "quote did not close the inspector");

  // Unmount the portal; MUI's focus trap must release the original control.
  await show(null);
  check(!document.querySelector("[data-ui-tool-inspector='open']"), "closed inspector retained its modal layer");
  const opener = document.createElement("button");
  document.body.append(opener);
  try {
    opener.focus();
    await show("t35");
    await show(null);
    check(document.activeElement === opener, "closing the inspector did not restore focus");
  } finally {
    opener.remove();
  }
  await show("t35");
}

export async function runToolInspectorBrowserConformance(
  keepFixture = false,
): Promise<string[]> {
  const items: RenderItem[] = [];
  for (let index = 0; index < 40; index++) {
    items.push({
      key: `m${index}`,
      kind: "message",
      role: "assistant",
      chunks: [{ type: "text", text: `step ${index}` }],
    });
    const command =
      `cd /home/draven/.local/state/cowboy-machine/worktrees/sess-1791179743143 && rg -n pattern ${index}`;
    items.push({
      key: `t${index}`,
      kind: "tool",
      id: `t${index}`,
      toolKind: "execute",
      toolName: "Bash",
      status: "completed",
      title: command,
      rawInput: {
        command,
        description:
          "Inspect the focus state before Normal-mode Space reaches the leader group and the pending-input owner",
      },
      content: [{ type: "content", content: { type: "text", text: "ok" } }],
    });
  }
  items.push(readImage("inline", { data: PNG }));
  items.push(readImage("missing", { url: "/api/artifacts/missing.png" }));
  const mcp = (
    key: string,
    server: string,
    tool: string,
    args: Record<string, unknown>,
    rawOutput?: unknown,
  ): RenderItem => {
    const item = derive([{
      session_id: "fixture",
      seq: 1,
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: key,
        title: `mcp.${server}.${tool}`,
        kind: "search",
        status: "completed",
        rawInput: { server, tool, arguments: args },
        ...(rawOutput === undefined ? {} : { rawOutput }),
      },
    }])[0]!;
    return { ...item, key };
  };
  items.push(mcp("help", "cowboy", "cowboy_read", { help: "calls" }, {
    result: {
      content: [{
        type: "text",
        text: JSON.stringify({
          api: "cowboy-ts-v1",
          types: "interface Calls { list(): Promise<Call[]>; }",
        }),
      }],
    },
    error: null,
  }));
  items.push(
    mcp("program", "cowboy", "cowboy_read", {
      code: "return await cowboy.session.info();",
      language: "ts",
    }, { status: "busy", queued: 0 }),
  );
  items.push(
    mcp("action", "cowboy", "cowboy_execute", {
      action: "review.start",
      arguments: { title: "Review tool UX" },
      operation: "review-1",
    }, { receipt: { status: "accepted", operation: "review-1" } }),
  );
  items.push(
    mcp("memory", "zion", "memory_search", { query: "tool UX" }, {
      content: [],
      structuredContent: {
        hits: [{
          title: "Tool result UX",
          snippet: "Preserve structured results",
          ref: { id: "mem-01234567", revision: 3 },
        }],
        truncated: false,
      },
    }),
  );
  items.push(mcp("absent", "zion", "memory_get", { id: "mem-76543210" }));
  items.push(mcp("record", "zion", "memory_get", { id: "mem-01234567" }, {
    structuredContent: {
      id: "mem-01234567",
      revision: 3,
      title: "Tool result UX",
      body: "Readable **memory body**",
      sources: [{ quote: "Supporting evidence" }],
    },
  }));
  items.push(
    mcp("error", "other-server", "lookup", { query: "test" }, {
      result: null,
      error: { message: "Service unavailable" },
    }),
  );
  items.push(mcp("empty", "cowboy", "cowboy_status", {}, { content: [] }));
  items.push(mcp("external-hits", "other-server", "search", { query: "file" }, {
    structuredContent: { hits: [{ title: "File search hit", snippet: "A file" }] },
  }));
  items.push(mcp("external-record", "other-server", "get", { id: "document" }, {
    structuredContent: {
      title: "External document", body: "Document body", id: "document", revision: 3,
    },
  }));
  items.push(mcp("long-result", "cowboy", "cowboy_read", {
    code: "return await cowboy.session.history({kinds:['tool'],limit:20});",
  }, {
    structuredContent: {
      status: "completed",
      saved: {
        matches: Array.from({ length: 40 }, (_, seq) => ({
          seq,
          path: "/update/content/0/value/result/content/0/text",
          text: `Recorded tool result ${seq}`,
        })),
        scanned: 64,
        source: "durable",
      },
    },
  }));
  items.push({ key: "before-long-shell", kind: "message", role: "assistant", chunks: [{ type: "text", text: "Context before a long command" }] });
  const longShellDescription = "Run a long generated script";
  items.push({
    key: "long-shell",
    kind: "tool",
    id: "long-shell",
    toolKind: "execute",
    toolName: "Bash",
    status: "completed",
    title: "long script",
    rawInput: {
      description: longShellDescription,
      command: Array.from({ length: 160 }, (_, line) => `echo "generated line ${line}"`).join("\n"),
    },
    content: [{ type: "content", content: { type: "text", text: "ok" } }],
  });
  const runs = toolRuns(items);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let locatedKeys: string[] = [];
  let selectedKeys: string[] = [];
  const closedKeys: (string | null)[] = [];
  const quotes: string[] = [];
  const show = async (selectedKey: string | null, desktop = true, quote = false): Promise<void> => {
    const browser = (
      <ToolDetailsBrowser
        items={items}
        runs={runs}
        selectedKey={selectedKey}
        desktop={desktop}
        provider="claude"
        onSelect={(key) => selectedKeys.push(key)}
        onClose={() => closedKeys.push(selectedKey)}
        onLocate={(key) => locatedKeys.push(key)}
        onQuoteToPrompt={quote ? (citation) => quotes.push(citation) : undefined}
        historyComplete={false}
      />
    );
    flushSync(() =>
      root.render(
        <BrowserProductTheme>
          <CssBaseline />
          {desktop
            ? (
              <DesktopWorkspaceProvider>
                <DesktopCommandProvider>{browser}</DesktopCommandProvider>
              </DesktopWorkspaceProvider>
            )
            : browser}
        </BrowserProductTheme>,
      )
    );
    // Details mount after the inspector's 320ms skeleton.
    await wait(700);
  };
  try {
    await checkScrollEdges();
    await show("t35");
    const nav = document.querySelector<HTMLElement>(
      "nav[aria-label='Tool run history']",
    );
    check(nav, "missing tool run history");
    check(
      nav.scrollWidth <= nav.clientWidth,
      `history overflows sideways: ${nav.scrollWidth} > ${nav.clientWidth}`,
    );
    check(nav.scrollLeft === 0, "history panned sideways to the selected run");
    await verifyDesktopV4Inspector(show, selectedKeys, locatedKeys, closedKeys, quotes);

    await show("inline");
    const image = document.querySelector<HTMLImageElement>(
      "[data-tool-output-images] img",
    );
    check(image, "image Read did not render its image");
    for (let attempt = 0; attempt < 20 && !image.complete; attempt++) {
      await wait(50);
    }
    check(image.naturalWidth === 1, "image Read did not load its bytes");

    await show("missing");
    for (
      let attempt = 0;
      attempt < 40 && document.querySelector("[data-tool-output-images]");
      attempt++
    ) await wait(50);
    check(
      !document.querySelector("[data-tool-output-images]"),
      "an unloadable image stayed on screen",
    );
    check(
      document.body.textContent?.includes("No output"),
      "an unloadable image lost the text fallback",
    );
    await show("help");
    check(
      document.body.textContent?.includes("API reference"),
      "MCP help lost its typed reference",
    );
    check(
      document.body.textContent?.includes("Calls"),
      "MCP opaque help result disappeared",
    );
    check(
      document.querySelector("[aria-label='Tool detail view']"),
      "MCP search kind incorrectly forced Raw",
    );
    const raw = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Raw");
    check(raw, "missing raw escape hatch");
    locatedKeys = [];
    selectedKeys = [];
    raw.focus();
    raw.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
    await wait(50);
    check(locatedKeys.length === 0, "bare Enter on a focused button inside ToolDetailsBrowser must not trigger onLocate");
    raw.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true, cancelable: true }));
    await wait(50);
    check(selectedKeys.length === 1, "j advances run inside ToolDetailsBrowser under DesktopCommandProvider");
    raw.click();
    await wait(150);
    check(
      document.body.textContent?.includes("tool_result"),
      "Raw omitted original opaque envelope",
    );
    const formatted = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === "Formatted");
    formatted?.click();
    await wait(150);
    check(
      document.body.textContent?.includes("API reference"),
      "Formatted result did not return",
    );

    await show("program");
    check(
      document.body.textContent?.includes("Program") &&
        document.body.textContent.includes("cowboy.session.info"),
      "CodeAct program not exposed",
    );
    await show("action");
    check(
      document.body.textContent?.includes("review.start") &&
        document.body.textContent.includes("accepted"),
      "operation/receipt missing",
    );
    await show("memory");
    check(
      document.querySelector("[data-memory-results]")?.textContent?.includes(
        "Preserve structured results",
      ),
      "structured-only memory results missing",
    );
    await show("record");
    check(
      document.querySelector("[data-memory-record] strong")?.textContent ===
        "memory body",
      "memory body lost Markdown rendering",
    );
    const evidence = document.querySelector<HTMLDetailsElement>(
      "[data-memory-record] details",
    );
    check(
      evidence && !evidence.open &&
        evidence.textContent?.includes("Supporting evidence"),
      "memory evidence not inspectable",
    );
    await show("absent");
    check(
      document.body.textContent?.includes(
        "No result was recorded for this call.",
      ),
      "missing history result conflated with empty return",
    );
    await show("empty");
    check(
      document.body.textContent?.includes("Tool returned an empty result."),
      "explicit empty result not explained",
    );
    await show("error");
    check(
      document.body.textContent?.includes("Service unavailable") &&
        document.body.textContent.includes("Tool reported an error"),
      "transport error hidden",
    );
    for (const [key, text] of [
      ["external-hits", "File search hit"],
      ["external-record", "External document"],
    ]) {
      await show(key!);
      check(
        document.body.textContent?.includes(text!) &&
          !document.querySelector("[data-memory-results], [data-memory-record]"),
        "another MCP server's data was mislabeled as memory",
      );
    }

    // A bleeding Mobile reader pads its scroller for the status area. Both the
    // selected tool and an expanded block's sticky controls clear it once.
    document.documentElement.style.setProperty("--cowboy-system-top-clearance", "59px");
    try {
      await show("t35", false);
      check(!document.querySelector("[data-ui-overlay='inspector'], [data-ui-tool-detail], [data-ui-inspector-rail]"), "Mobile inherited the Desktop inspector");
      check(document.querySelector("button[aria-label='Close tool details']") && document.querySelector("button[aria-label='Previous tool run']") && document.querySelector("button[aria-label='Next tool run']"), "Mobile reader lost its navigation island controls");
      await show("long-shell", false);
      const title = [...document.querySelectorAll<HTMLElement>("p")]
        .find((node) => node.textContent === longShellDescription);
      check(title, "missing long shell title");
      const reader = scrollableAncestor(title);
      check(reader, "missing Mobile tool reader");
      const inset = (): number => parseFloat(getComputedStyle(reader).paddingTop);
      check(Math.abs(inset() - 79) < 1, `reader inset fixture is ${inset()}`);
      const titleTop = title.getBoundingClientRect().top - reader.getBoundingClientRect().top;
      check(titleTop >= inset() - 1, `opened tool hides under the status area at ${titleTop}`);
      const expand = [...reader.querySelectorAll<HTMLButtonElement>("button[aria-expanded='false']")]
        .find((button) => button.textContent?.includes("Expand"));
      check(expand, "long command has no expand action");
      expand.click();
      await wait(150);
      const collapse = reader.querySelector<HTMLButtonElement>("[aria-label='Collapse content']");
      check(collapse, "expanded command lost collapse");
      reader.scrollTop += 900;
      await wait(150);
      const stuck = collapse.getBoundingClientRect().top - reader.getBoundingClientRect().top;
      check(stuck >= inset() - 1 && stuck <= inset() + 6, `sticky fold control landed at ${stuck}, expected ${inset()}`);
      const row = collapse.closest<HTMLElement>("[data-fold-toolbar]")!.getBoundingClientRect();
      const under = document.elementFromPoint(row.left + 24, row.top + row.height / 2);
      check(!under?.closest("[data-fold-toolbar]"), "sticky controls paint a slab over the code");
      check(collapse.contains(document.elementFromPoint(
        collapse.getBoundingClientRect().left + 22,
        collapse.getBoundingClientRect().top + 22,
      )), "sticky fold control is not tappable");
      // Touch shows one toggle; a fine pointer shows both states.
      const wrapControl = (label: string): HTMLButtonElement | undefined =>
        document.querySelector<HTMLButtonElement>(`button[aria-label^='${label} line layout:']`) ??
        [...document.querySelectorAll<HTMLButtonElement>(`[aria-label='${label} line layout'] button`)]
          .find((button) => button.textContent === "Wrap");
      const wrap = wrapControl("Command");
      check(wrap, "missing command line layout");
      wrap.click();
      await show("t35", false);
      check(wrapControl("Output")?.getAttribute("aria-pressed") === "true", "line layout reset when moving to another tool");
    } finally {
      document.documentElement.style.removeProperty("--cowboy-system-top-clearance");
    }

    // Exercise the shared result/argument frame at phone, tablet and desktop
    // pane widths, including long operation IDs and structured values. The
    // actual product theme owns typography, touch targets and code wrapping.
    for (const width of [320, 390, 768, 1100]) {
      const fixture = document.createElement("div");
      fixture.style.width = `${width}px`;
      container.append(fixture);
      const fixtureRoot = createRoot(fixture);
      flushSync(() =>
        fixtureRoot.render(
          <BrowserProductTheme>
            <ToolBody
              ctx={{
                provider: "future-provider",
                toolName: "mcp__cowboy__cowboy_execute",
                kind: "execute",
                title: "MCP",
                rawInput: {
                  action: "preferences.update",
                  operation: "x".repeat(200),
                  arguments: { description: "long field ".repeat(30) },
                },
                content: {
                  structuredContent: { value: "multilingual 中文 ".repeat(40) },
                },
                running: false,
                status: "completed",
              }}
            />
          </BrowserProductTheme>,
        )
      );
      await wait(200);
      const overflow = [...fixture.querySelectorAll<HTMLElement>("*")].filter((
        node,
      ) =>
        node.getBoundingClientRect().right >
          fixture.getBoundingClientRect().right + 1
      ).slice(0, 4).map((node) =>
        `${node.tagName}.${node.className}:${node.getBoundingClientRect().width}`
      ).join("; ");
      check(
        fixture.scrollWidth <= width + 1,
        `MCP frame overflows ${width}px: ${fixture.scrollWidth}; ${overflow}`,
      );
      flushSync(() => fixtureRoot.unmount());
      fixture.remove();
    }
    flushSync(() => root.render(null));
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let copied = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => { copied = text; } },
    });
    try {
      for (const width of [320, 390, 768, 1100].filter((value) => value <= window.innerWidth)) {
        for (const renderer of ["highlighted", "lightweight", "markdown"] as const) {
          const lines = renderer === "highlighted" ? 80 : 1300;
          const code = Array.from({ length: lines }, (_, index) =>
            `const value${index} = "exact source ${index}";`
          ).join("\n");
          const fixture = document.createElement("div");
          Object.assign(fixture.style, {
            position: "fixed", top: "0", left: "0", zIndex: "2000",
            width: `${width}px`, height: "360px", overflow: "auto",
          });
          container.append(fixture);
          const fixtureRoot = createRoot(fixture);
          try {
            flushSync(() => fixtureRoot.render(
              <BrowserProductTheme>
                <CssBaseline />
                {renderer === "markdown"
                  ? <Markdown text={"```typescript\n" + code + "\n```"} />
                  : <CodeView code={code} lang="typescript" maxHeight={120} />}
              </BrowserProductTheme>,
            ));
            await wait(250);
            const expand = fixture.querySelector<HTMLButtonElement>("button[aria-expanded='false']");
            check(expand, "long code has no expand action");
            expand.focus();
            expand.click();
            await wait(100);
            const toolbar = fixture.querySelector<HTMLElement>("[data-fold-toolbar]")!;
            const copy = toolbar.querySelector<HTMLButtonElement>("[aria-label='Copy code']")!;
            const collapse = toolbar.querySelector<HTMLButtonElement>("[aria-label='Collapse content']")!;
            check(copy && collapse, "expanded code lost copy or collapse");
            check(document.activeElement === collapse, "expansion lost keyboard focus");
            const separated = (): void => {
              const a = copy.getBoundingClientRect();
              const b = collapse.getBoundingClientRect();
              check(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
                "copy and collapse hit targets overlap");
              for (const button of [copy, collapse]) {
                const box = button.getBoundingClientRect();
                if (matchMedia("(pointer: coarse)").matches) {
                  check(box.width >= 44 && box.height >= 44, "code toolbar has an undersized touch target");
                }
                check(button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
                  "code toolbar action is covered by another element");
              }
              check(fixture.scrollWidth <= width + 1, "code toolbar widens the pane");
            };
            separated();
            check(toolbar.getBoundingClientRect().bottom <= fixture.querySelector("pre")!.getBoundingClientRect().top + 1,
              "code toolbar covers the first line");
            fixture.scrollTop = 200;
            await wait(100);
            separated();
            check(Math.abs(toolbar.getBoundingClientRect().top - fixture.getBoundingClientRect().top) < 2,
              "expanded code toolbar did not stay reachable while scrolling");
            fixture.style.paddingTop = "67px";
            await wait(50);
            check(Math.abs(toolbar.getBoundingClientRect().top - fixture.getBoundingClientRect().top - 67) < 2,
              "Sticky code actions must clear the reader's inset exactly once");
            separated();
            fixture.style.removeProperty("padding-top");
            copy.click();
            await wait(50);
            check(copied === code, "copy lost exact highlighted or lightweight source");
            separated();
            check(collapse.isConnected, "copy accidentally collapsed the code");
            collapse.focus();
            collapse.click();
            await wait(100);
            check(!fixture.querySelector("[aria-label='Collapse content']") &&
              fixture.querySelector("button[aria-expanded='false']"),
              "collapse did not restore the compact preview");
            check(document.activeElement === fixture.querySelector("button[aria-expanded='false']"),
              "collapse lost keyboard focus");
          } finally {
            flushSync(() => fixtureRoot.unmount());
            fixture.remove();
          }
        }
      }
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
    // The app font scale shrinks rem geometry (65% by default). ToolStatusChip
    // (shown once a tool opens in ToolDetailsBrowser) keeps MUI's 24px floor
    // inside its 1.5rem slot without escaping a padded container.
    const rootFont = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "65%";
    const cards = document.createElement("div");
    cards.style.width = "390px";
    container.append(cards);
    const cardsRoot = createRoot(cards);
    try {
      flushSync(() =>
        cardsRoot.render(
          <BrowserProductTheme>
            {(["completed", "pending"] as const).map((status) => (
              <Paper key={status} elevation={0} sx={{ p: 1, mb: 0.5 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <div style={{ flex: 1, minWidth: 0 }}>{status}</div>
                  <ToolStatusChip status={status} />
                </Stack>
              </Paper>
            ))}
          </BrowserProductTheme>,
        )
      );
      await wait(100);
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const chips = [...cards.querySelectorAll<HTMLElement>(".MuiChip-root")];
      check(chips.length === 2, "tool cards lost their status badges");
      check(chips.map((chip) => chip.textContent).join(",") === "Done,Pending", "tool status labels are not sentence case");
      const heights = chips.map((chip) => chip.getBoundingClientRect().height);
      check(heights.every((height) => height >= 23.5), `tool status badge lost its 24px floor: ${heights.join(",")}`);
      check(Math.abs(heights[0]! - heights[1]!) < 0.5, "Done and Pending badges differ in height");
      for (const chip of chips) {
        const slot = chip.parentElement!.getBoundingClientRect();
        check(Math.abs(slot.height - 1.5 * rem) < 0.5, `tool status badge slot grew the row: ${slot.height}`);
        const paper = chip.closest<HTMLElement>(".MuiPaper-root")!.getBoundingClientRect();
        const box = chip.getBoundingClientRect();
        check(box.top >= paper.top && box.bottom <= paper.bottom, "tool status badge escapes its card");
        check(Number.parseFloat(getComputedStyle(chip).borderTopLeftRadius) >= box.height / 2 - 0.5, "tool status badge is not a pill");
      }
    } finally {
      flushSync(() => cardsRoot.unmount());
      cards.remove();
      document.documentElement.style.fontSize = rootFont;
    }
    await verifyCollapsedShellPreviews(container);
    await show("long-result", false);
    const cover = document.querySelector<HTMLElement>('[role="dialog"]')!;
    cover.style.setProperty("--cowboy-system-top-clearance", "47px");
    const veil = getComputedStyle(cover, "::after");
    check(veil.backgroundImage.includes("linear-gradient") && veil.height === "67px" && veil.pointerEvents === "none", "Tool reader owns a theme-aware safe-area veil");
    cover.style.removeProperty("--cowboy-system-top-clearance");
    await show("t0", true);
    check(
      document.querySelector('[data-tool-run-index="0"] [data-shell-preview="true"]'),
      "Desktop history rail did not render highlighted shell preview",
    );
    check(
      document.querySelector('[data-ui-tool-detail-header] [role="note"][aria-label="Done"]') &&
        !document.querySelector('[data-ui-tool-detail-header] .MuiChip-root'),
      "Tool details header did not show borderless v4 Done status badge on open",
    );
    if (keepFixture) await show("long-result", window.innerWidth >= 1000);
    return [
      "v4 workspace layout, semantic selected row, single-home actions and keyboard ownership; long history does not pan the rail",
      "an image Read shows its image",
      "an unloadable image Read falls back to the text presentation",
      "MCP help and typed results retain Formatted and Raw views",
      "CodeAct programs and action receipts are readable",
      "structured-only memory hits render as cards",
      "memory bodies and evidence retain readable and inspectable views",
      "historical missing and explicit empty results are distinct",
      "transport errors remain visible",
      "other MCP servers retain their own search and document semantics",
      "phone, tablet and desktop MCP frames stay within their pane",
      "highlighted and large code controls stay separate, sticky and independently operable",
      "scaled tool status badges keep their pill inset without growing the card",
      "collapsed shell cards and history rail flatten multiline commands with bounded syntax previews",
    ];
  } finally {
    if (!keepFixture) {
      flushSync(() => root.unmount());
      container.remove();
    }
  }
}

export { mountToolDensityFixture, runToolRowBrowserConformance } from "./tools/toolRowBrowserConformance";
