/** Inline widgets rendered by the real Markdown renderer in the product theme
 *  at phone, tablet and Desktop widths (docs/widgets.md §13). */
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Box, CssBaseline } from "@mui/material";
import { approval, comparison, statusTable } from "../../contracts/widget-v1.examples.ts";
import { isMac } from "./platform";
import { DesktopEscapeGuardFixture } from "./desktop/DesktopEscapeGuardFixture";
import { UI_FONT_FAMILY } from "./ui";
import { inspectorChoiceChecks, pressWidget } from "./widgets/widgetChoiceBrowserChecks";
import { BrowserProductTheme } from "./browserProductTheme";
import { Markdown } from "./Markdown";
import { parseWidgetValue } from "./widgets/widgetDocument";
import WidgetView from "./widgets/WidgetView";
import { setInteractionTransport, type DecidedInput } from "./widgets/widgetInteractions";
import { SurfaceContext, type SurfaceProfile } from "./surface/SurfaceProfile";
import { DesktopWorkspaceProvider } from "./desktop/DesktopWorkspaceController";
import { DesktopCommandProvider } from "./desktop/commands/DesktopCommandProvider";

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label);
}

const fence = (value: unknown): string =>
  `Report:\n\n\`\`\`cowboy-widget\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`;

async function waitFor<T>(probe: () => T | null | undefined, label: string): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const found = probe();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out: ${label}`);
}

export async function runWidgetsBrowserConformance(): Promise<string[]> {
  const passed: string[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (
    width: number,
    text: string,
    streaming = false,
    surface: SurfaceProfile | null = null,
  ): void =>
    flushSync(() =>
      root.render(
        <BrowserProductTheme>
          <CssBaseline />
          <SurfaceContext.Provider value={surface}>
            <Box data-width={width} sx={{ width, p: 1 }}>
              <Markdown text={text} streaming={streaming} />
            </Box>
          </SurfaceContext.Provider>
        </BrowserProductTheme>,
      ),
    );

  for (const width of [320, 375, 768, 1100]) {
    render(width, fence(statusTable));
    const widget = await waitFor(
      () => container.querySelector<HTMLElement>("[data-cowboy-widget]"),
      `widget at ${width}`,
    );
    const table = await waitFor(
      () => container.querySelector<HTMLElement>("[data-widget-table]"),
      `table at ${width}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const mode = table.getAttribute("data-widget-table");
    check(
      width < 560 ? mode === "cards" : mode === "table",
      `four columns at ${width}px render as ${mode}`,
    );
    check(
      widget.scrollWidth <= widget.clientWidth + 1,
      `no horizontal overflow at ${width}px (${widget.scrollWidth} > ${widget.clientWidth})`,
    );
    passed.push(`status table ${width}px`);
  }

  render(320, fence(comparison));
  const compact = await waitFor(
    () => container.querySelector<HTMLElement>("[data-widget-table]"),
    "three-column table",
  );
  check(
    compact.getAttribute("data-widget-table") === "table",
    "three columns stay a table on a phone",
  );
  passed.push("three columns stay a table");

  render(768, '```cowboy-widget\n{"schema":"cowboy.widget/1","title":"Half', true);
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(!container.querySelector("[data-cowboy-widget]"), "an open fence never renders a widget");
  check(container.textContent?.includes("Half"), "an open fence streams as code");
  passed.push("streaming fence shows source");

  render(
    768,
    '```cowboy-widget\n{"schema":"cowboy.widget/1","title":"x","root":{"type":"table","columns":["a"],"rows":[[1,2]]}}\n```\n',
  );
  await waitFor(() => container.querySelector("[data-widget-invalid]"), "invalid notice");
  check(
    !container.querySelector("[data-cowboy-widget]"),
    "an invalid document never renders a widget",
  );
  check(container.textContent?.includes('"columns"'), "an invalid document keeps its source");
  passed.push("invalid fence falls back to source");

  render(320, fence(edgeWidget));
  const edge = await waitFor(
    () => container.querySelector<HTMLElement>("[data-cowboy-widget]"),
    "edge widget",
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(
    edge.scrollWidth <= edge.clientWidth + 1,
    `a long card status does not overflow (${edge.scrollWidth} > ${edge.clientWidth})`,
  );
  const badge = edge.querySelector<HTMLElement>("[data-ui-status-badge]")!;
  check(
    badge.getBoundingClientRect().right <= edge.getBoundingClientRect().right + 1,
    "the long status pill ellipsizes inside the card",
  );
  const inner = [...edge.querySelectorAll<HTMLDetailsElement>("details")].find(
    (details) => !details.open,
  )!;
  const glyphs = [...inner.querySelectorAll<SVGElement>(":scope > summary > svg")].filter(
    (glyph) => getComputedStyle(glyph).display !== "none",
  );
  check(
    glyphs.length === 1 && glyphs[0]!.classList.contains("widget-section-closed"),
    "a collapsed section inside an open one keeps its own disclosure glyph",
  );
  passed.push("long card status and nested section disclosure");

  passed.push(...(await inspectorChecks(render, container)));
  root.unmount();
  passed.push(await desktopKeyChecks(container));
  passed.push(await imageChecks(container));
  const interaction = await interactionChecks(container);
  await inspectorChoiceChecks(container, decisionWidget, DESKTOP);
  passed.push(`${interaction}; inspector digits and Mod+Enter`);
  passed.push(await mobileChoiceGeometryChecks(container));

  container.remove();
  return passed;
}

const edgeWidget = {
  schema: "cowboy.widget/1",
  title: "Edges",
  root: {
    type: "stack",
    children: [
      {
        type: "card",
        title: "Rollout",
        status: {
          label: "Waiting for the platform team to approve the production rollout window",
          tone: "warning",
        },
        children: [{ type: "text", text: "Two regions remain." }],
      },
      {
        type: "section",
        title: "Outer",
        children: [
          {
            type: "section",
            title: "Inner",
            collapsed: true,
            children: [{ type: "text", text: "Hidden detail" }],
          },
        ],
      },
    ],
  },
};

const mobileChoiceWidget = {
  schema: "cowboy.widget/1",
  title: "Icon 视觉构图调校",
  presentation: { inline: true, height: "lg" as const },
  root: {
    type: "stack",
    gap: "md",
    children: [
      {
        type: "choice",
        id: "framing",
        label: "选择要上线发布的 Icon 构图方案",
        options: [
          {
            value: "A",
            label: "A · 挺拔帆姿居中（推荐）",
            detail:
              "68% 宽 · +10% 纵向舒展 · 左右留白 17.1%/14.8% · 视觉重心上提居中，消除左右紧/上下空",
          },
          {
            value: "B",
            label: "B · 原比例对称居中",
            detail: "66% 宽 · 严格保持原比例 · 左右留白 18.1%/15.9% · 视觉重心上提居中",
          },
          {
            value: "C",
            label: "C · Apple Pro 克制留白",
            detail:
              "62% 宽 · +8% 纵向舒展 · 左右留白 20.0%/17.9% · https://example.invalid/very-long-unbreakable-asset-path-segment-for-overflow-check",
          },
        ],
        submit: { label: "应用此构图并重新发布上线" },
      },
      {
        type: "choice",
        id: "checks",
        label: "附加检查项",
        multiple: true,
        options: [
          { value: "dark", label: "深色模式对比度", detail: "核验 32px / 64px / 180px 视觉边缘" },
          { value: "mask", label: "Maskable 安全留白", detail: "四周保持 >= 14% 安全边距" },
        ],
      },
    ],
  },
};

/** Narrow mobile widths must never clip or squish Radio/Checkbox controls
 *  inside Collapsible's overflow:hidden container, even with long details. */
async function mobileChoiceGeometryChecks(container: HTMLElement): Promise<string> {
  const parsed = parseWidgetValue(mobileChoiceWidget);
  check(parsed.ok, "the mobile choice widget validates");
  const phone: SurfaceProfile = {
    kind: "mobile",
    input: "touch",
    touchCapable: true,
    finePointer: false,
    hover: false,
  };
  const root = createRoot(container);
  try {
    for (const width of [320, 375]) {
      flushSync(() =>
        root.render(
          <SurfaceContext.Provider value={phone}>
            <BrowserProductTheme>
              <CssBaseline />
              <Box sx={{ width, p: 1 }}>
                <WidgetView
                  document={parsed.document}
                  verified
                  handle="w14"
                  interaction={{
                    sessionId: "s",
                    widgetId: "w14",
                    revision: 1,
                    closed: false,
                    decided: {},
                  }}
                />
              </Box>
            </BrowserProductTheme>
          </SurfaceContext.Provider>,
        ),
      );
      const widget = await waitFor(
        () => container.querySelector<HTMLElement>("[data-cowboy-widget]"),
        `mobile choice widget at ${width}`,
      );
      const clipBox = widget.querySelector<HTMLElement>(
        "[data-cowboy-widget] > div:nth-child(2) > div",
      );
      check(clipBox, "collapsible clip container exists");
      const clipRect = clipBox.getBoundingClientRect();
      const options = [...widget.querySelectorAll<HTMLElement>("[data-widget-choice-option]")];
      check(options.length === 5, `all 5 choice options render at ${width}px`);
      const probe = document.createElement("span");
      probe.style.fontFamily = UI_FONT_FAMILY.ui;
      document.body.append(probe);
      const family = getComputedStyle(probe).fontFamily;
      probe.remove();
      for (const option of options) {
        const label = option.querySelector(".MuiFormControlLabel-label");
        check(
          label && getComputedStyle(label).fontFamily === family,
          "widget option titles use the UI face",
        );
        const control = option.querySelector<HTMLElement>(".MuiRadio-root, .MuiCheckbox-root");
        const svg = control?.querySelector<SVGElement>("svg");
        check(control && svg, "each choice option draws its control svg");
        const svgRect = svg.getBoundingClientRect();
        check(
          option.getBoundingClientRect().height >= 44 - 0.5,
          "touch option row is at least 44 CSS px",
        );
        check(!option.querySelector("kbd"), "touch choice has no Desktop digit keycaps");
        check(
          svgRect.left >= clipRect.left - 0.5,
          `choice icon not clipped on left at ${width}px (${svgRect.left} < ${clipRect.left})`,
        );
        check(
          svgRect.width >= 16 && Math.abs(svgRect.width - svgRect.height) <= 1,
          `choice icon stays square and un-squished at ${width}px (${svgRect.width}x${svgRect.height})`,
        );
      }
      check(
        widget.scrollWidth <= widget.clientWidth + 1,
        `no horizontal overflow in choice widget at ${width}px (${widget.scrollWidth} > ${widget.clientWidth})`,
      );
    }
    const firstOption = container.querySelector<HTMLElement>("[data-widget-choice-option]");
    check(firstOption, "first choice option exists");
    firstOption.click();
    await waitFor(
      () => firstOption.getAttribute("data-selected") === "true",
      "selected option marks its tile",
    );
    return "mobile choice radio/checkbox icons never clip or squish";
  } finally {
    root.unmount();
  }
}

const pictureWidget = {
  schema: "cowboy.widget/1",
  title: "Screenshots",
  root: {
    type: "stack",
    children: [
      {
        type: "image",
        alt: "Build dashboard",
        caption: "after the fix",
        src: { kind: "artifact", url: `/api/artifacts/${"a".repeat(64)}.png` },
      },
      {
        type: "image",
        alt: "Status glyph",
        src: {
          kind: "data",
          mime: "image/png",
          base64:
            "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4VqFBEmIY1TCqYfhqAAAUGoYQFRF6QAAAAABJRU5ErkJggg==",
        },
      },
    ],
  },
};

/** A published widget draws its verified images and opens them in the
 *  lightbox; the same document as an inline fence shows only `alt` text. */
async function imageChecks(container: HTMLElement): Promise<string> {
  const root = createRoot(container);
  const parsed = parseWidgetValue(pictureWidget);
  check(parsed.ok, "the picture widget validates");
  try {
    flushSync(() =>
      root.render(
        <BrowserProductTheme>
          <CssBaseline />
          <Box sx={{ width: 760, p: 1 }}>
            <WidgetView document={parsed.document} verified />
            <Markdown text={fence(pictureWidget)} />
          </Box>
        </BrowserProductTheme>,
      ),
    );
    const images = await waitFor(() => {
      const found = [...container.querySelectorAll<HTMLImageElement>("[data-widget-image] img")];
      return found.length === 2 && found.every((image) => image.complete && image.naturalWidth > 0)
        ? found
        : null;
    }, "published images load").catch((error: unknown) => {
      const detail = [
        ...container.querySelectorAll<HTMLImageElement>("[data-widget-image] img"),
      ].map((image) => ({
        scheme: image.src.split(":")[0],
        complete: image.complete,
        width: image.naturalWidth,
        rect: image.getBoundingClientRect().toJSON(),
      }));
      throw new Error(
        `${String(error)}; images=${JSON.stringify(detail)}; placeholders=${container.querySelectorAll("[data-widget-image-placeholder]").length}`,
      );
    });
    check(images[0]!.naturalWidth === 48, "the artifact loads through ProtectedImage");
    check(images[1]!.getBoundingClientRect().width <= 128, "a data image stays within 128 px");
    const placeholders = container.querySelectorAll("[data-widget-image-placeholder]");
    check(placeholders.length === 2, "an inline fence shows alt text, never pixels");
    container.querySelector<HTMLElement>("[data-widget-image]")!.click();
    await waitFor(
      () => document.querySelector("[role='dialog'] img[alt='Build dashboard']"),
      "the lightbox opens the image",
    );
    return "published images load and open; inline images stay text";
  } finally {
    root.unmount();
  }
}

const decisionWidget = {
  schema: "cowboy.widget/1",
  title: "Cleanup",
  root: {
    type: "stack",
    children: [
      {
        type: "choice",
        id: "cache",
        label: "Which cache may be removed?",
        options: [
          { value: "cargo", label: "Cargo target" },
          { value: "logs", label: "Old logs" },
        ],
      },
      { type: "button", id: "yes", label: "Approve", action: { kind: "prompt" }, group: "go" },
      { type: "button", id: "no", label: "Reject", action: { kind: "prompt" }, group: "go" },
      { type: "button", id: "copy", label: "Copy id", action: { kind: "copy", text: "w-1" } },
    ],
  },
};

/** Choose, confirm the exact message, send; decided inputs are inert; a
 *  widget that changed since the preview shows the new message instead. */
async function interactionChecks(container: HTMLElement): Promise<string> {
  const parsed = parseWidgetValue(decisionWidget);
  check(parsed.ok, "the decision widget validates");
  const calls: { node_id: string; values: string[]; message_sha256?: string }[] = [];
  let changeNext = false;
  setInteractionTransport(async (_session, _widget, request) => {
    calls.push(request);
    const message = `Widget #w9 “Cleanup” (revision 3), Which cache may be removed?: ${
      request.values.includes("logs") ? "Old logs" : "Cargo target"
    }`;
    if (request.message_sha256 && changeNext) {
      changeNext = false;
      return {
        status: 409,
        body: { code: "changed", message: `${message}!`, message_sha256: "h2" },
      };
    }
    return request.message_sha256
      ? { status: 200, body: { status: "sent", message } }
      : { status: 200, body: { message, message_sha256: "h1" } };
  });
  const root = createRoot(container);
  const render = (decided: Record<string, DecidedInput>): void =>
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider value={DESKTOP}>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopEscapeGuardFixture>
              <Box sx={{ width: 760, p: 1 }}>
                <WidgetView
                  document={parsed.document}
                  verified
                  handle="w9"
                  interaction={{ sessionId: "s", widgetId: "w", revision: 3, closed: false, decided }}
                />
              </Box>
            </DesktopEscapeGuardFixture>
          </BrowserProductTheme>
        </SurfaceContext.Provider>,
      ),
    );
  try {
    render({});
    const send = await waitFor(
      () => container.querySelector<HTMLButtonElement>('[data-widget-choice-send="cache"]'),
      "choice send",
    );
    check(send.disabled, "Send waits for a selection");
    const logs = [
      ...container.querySelectorAll<HTMLInputElement>('[data-widget-choice="cache"] input'),
    ][1]!;
    flushSync(() => logs.click());
    check(!send.disabled, "a selection enables Send");
    send.click();
    await waitFor(
      () => document.querySelector<HTMLElement>("[data-widget-confirm-message]"),
      "a clicked Send previews the message",
    );
    // Read through a function: `check` asserts, and a narrowed length would
    // make the later count look impossible to the type checker.
    const previews = (): number => calls.filter((call) => !call.message_sha256).length;
    check(calls.length === 1 && previews() === 1, "a clicked Send only previews");
    [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.trim().startsWith("Cancel"))!
      .click();
    await waitFor(
      () => !document.querySelector("[data-widget-confirm]"),
      "Cancel closes the preview",
    );
    const first = container.querySelector<HTMLInputElement>('[data-widget-choice="cache"] input')!;
    logs.focus();
    await pressWidget("1", "Digit1");
    check(first.checked && document.activeElement === first, "inline digit picks and moves cursor");
    await pressWidget("j", "KeyJ");
    check(document.activeElement === logs && first.checked, "inline j moves without picking");
    await pressWidget("2", "Digit2");
    check(logs.checked, "inline digit picks the second option");
    check(
      container.querySelector(
        '[data-widget-choice-send="cache"] kbd[data-shortcut-state="available"]',
      ),
      "Send chord is live in the choice",
    );
    await pressWidget("Escape", "Escape");
    check(
      document.activeElement?.getAttribute("data-desktop-widget-toggle") === "widget",
      "inline Escape returns to the row toggle",
    );
    logs.focus();
    await pressWidget("Enter", "Enter", isMac ? { metaKey: true } : { ctrlKey: true });
    const quoted = await waitFor(
      () => document.querySelector<HTMLElement>("[data-widget-confirm-message]"),
      "confirm shows the message",
    );
    check(
      quoted.textContent?.endsWith("Old logs"),
      `the exact message is shown (${quoted.textContent})`,
    );
    check(previews() === 2 && !calls.at(-1)!.message_sha256, "Mod+Enter also only previews");
    changeNext = true;
    document.querySelector<HTMLElement>("[data-widget-confirm-send]")!.click();
    await waitFor(
      () => document.querySelector("[data-widget-confirm-message]")?.textContent?.endsWith("!"),
      "a changed widget shows the new message",
    );
    document.querySelector<HTMLElement>("[data-widget-confirm-send]")!.click();
    await waitFor(
      () => !document.querySelector("[data-widget-confirm]"),
      "send closes the confirm",
    );
    check(calls.at(-1)!.message_sha256 === "h2", "the send carries the shown message's digest");
    await waitFor(
      () => container.querySelector('[data-widget-choice="cache"] [data-widget-sent]'),
      "sent note",
    );
    render({
      yes: { labels: ["Approve"], chosen: true, atMs: 1 },
      no: { labels: ["Approve"], chosen: false, atMs: 1 },
    });
    const yes = container.querySelector<HTMLButtonElement>('[data-widget-button="yes"]')!;
    const no = container.querySelector<HTMLButtonElement>('[data-widget-button="no"]')!;
    check(yes.disabled && no.disabled, "a decided group is inert");
    check(
      yes.parentElement?.querySelector("[data-widget-sent]"),
      "the chosen button says it was sent",
    );
    const copy = container.querySelector<HTMLButtonElement>('[data-widget-button="copy"]')!;
    check(!copy.disabled, "copy acts locally");
    return "inline form motions, digits, focus and explicit submit; decisions preview, confirm and send; decided inputs are inert";
  } finally {
    setInteractionTransport(null);
    root.unmount();
  }
}

const DESKTOP: SurfaceProfile = {
  kind: "desktop",
  input: "keyboard-pointer",
  touchCapable: false,
  finePointer: true,
  hover: true,
};

function press(key: string): void {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

/** The real Desktop dispatcher: Tab selects the widget row, `l` opens the
 *  inspector, Esc closes it and returns focus to the row. */
async function desktopKeyChecks(container: HTMLElement): Promise<string> {
  const root = createRoot(container);
  flushSync(() =>
    root.render(
      <SurfaceContext.Provider value={DESKTOP}>
        <BrowserProductTheme>
          <CssBaseline />
          <DesktopEscapeGuardFixture>
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <Box data-desktop-pane="conversation" sx={{ width: 900, height: 700 }}>
                  <Box
                    data-desktop-region="conversation.transcript"
                    data-desktop-navigation="scroll"
                    data-desktop-focus-default
                    tabIndex={-1}
                    sx={{ height: 1, overflow: "auto", p: 1 }}
                  >
                    <Markdown text={fence(longWidget)} />
                  </Box>
                </Box>
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </DesktopEscapeGuardFixture>
        </BrowserProductTheme>
      </SurfaceContext.Provider>,
    ),
  );
  try {
    const toggle = await waitFor(
      () => container.querySelector<HTMLElement>('[data-desktop-widget-toggle="widget"]'),
      "widget row toggle",
    );
    container.querySelector<HTMLElement>("[data-desktop-region]")?.focus();
    await new Promise((resolve) => setTimeout(resolve, 60));
    press("Tab");
    check(document.activeElement === toggle, "Tab selects the widget row");
    press("l");
    await waitFor(() => document.querySelector("[data-widget-inspector]"), "l opens the inspector");
    check(toggle.getAttribute("aria-expanded") === "true", "the row reports its open inspector");
    const dialog = document.querySelector<HTMLElement>("[data-widget-inspector]")!;
    const visited: string[] = [];
    for (
      let step = 0;
      step < 6 && !document.activeElement?.closest(".MuiTableSortLabel-root");
      step += 1
    ) {
      press("j");
      await new Promise((resolve) => setTimeout(resolve, 30));
      visited.push(document.activeElement?.textContent?.slice(0, 20) ?? "");
    }
    const header = document.activeElement?.closest("th");
    check(
      header && dialog.contains(header),
      `j reaches a sort header inside the inspector (${visited.join(" | ")})`,
    );
    press("Enter");
    await new Promise((resolve) => setTimeout(resolve, 30));
    check(header.getAttribute("aria-sort") === "ascending", "Enter sorts by the focused header");
    press("Escape");
    await waitFor(() => !document.querySelector("[data-widget-inspector]"), "Esc closes");
    await waitFor(() => document.activeElement === toggle, "focus returns to the row");
    check(toggle.getAttribute("aria-expanded") === "false", "the row reports a closed inspector");
    return "Desktop keys select, open and leave a widget";
  } finally {
    root.unmount();
  }
}

const longWidget = {
  schema: "cowboy.widget/1",
  title: "Long report",
  root: {
    type: "stack",
    children: [
      {
        type: "table",
        sort: true,
        columns: ["Name", { label: "Size", format: "bytes", align: "end" }],
        rows: Array.from({ length: 120 }, (_, i) => [`item-${String(i)}`, ((i * 37) % 997) + 1]),
      },
      {
        type: "list",
        items: Array.from({ length: 60 }, (_, i) => ({ text: `entry ${String(i)}` })),
      },
    ],
  },
};

function firstSize(scope: ParentNode): string {
  return scope.querySelector("tbody tr td:nth-child(2)")?.textContent ?? "";
}

/** Preview bounds, header sort, and the inspector's paging and focus return. */
async function inspectorChecks(
  render: (width: number, text: string, streaming?: boolean, surface?: SurfaceProfile) => void,
  container: HTMLElement,
): Promise<string[]> {
  render(1100, fence(longWidget));
  const table = await waitFor(
    () => container.querySelector<HTMLElement>("[data-widget-table]"),
    "long table",
  );
  check(table.querySelectorAll("tbody tr").length === 20, "the preview draws 20 rows");
  check(table.textContent?.includes("100 more rows"), "the preview counts hidden rows");
  check(container.textContent?.includes("10 more items"), "the preview bounds a long list");
  const sizeHeader = table.querySelector<HTMLElement>("th:nth-child(2)");
  const sortButton = sizeHeader?.querySelector<HTMLElement>(".MuiTableSortLabel-root");
  check(sizeHeader && sortButton, "a sortable header has a sort control");
  flushSync(() => sortButton.click());
  check(sizeHeader.getAttribute("aria-sort") === "ascending", "first activation sorts ascending");
  check(firstSize(table) === "1 B", `ascending starts at the smallest size (${firstSize(table)})`);
  flushSync(() => sortButton.click());
  check(
    sizeHeader.getAttribute("aria-sort") === "descending",
    "second activation sorts descending",
  );
  const largest = Math.max(...longWidget.root.children[0]!.rows!.map((row) => Number(row[1])));
  check(
    firstSize(table) === `${String(largest)} B`,
    `descending starts at the largest size (${firstSize(table)})`,
  );
  const passed = ["preview bounds rows and items", "header sort cycles by value"];

  const open = container.querySelector<HTMLElement>("[data-widget-open]");
  check(open, "the widget header has Open");
  open.focus();
  open.click();
  const inspector = await waitFor(
    () => document.querySelector<HTMLElement>("[data-widget-inspector]"),
    "inspector",
  );
  check(inspector.querySelectorAll("tbody tr").length === 50, "the inspector pages 50 rows");
  check(
    inspector.querySelector("th:nth-child(2)")?.getAttribute("aria-sort") === "descending" &&
      firstSize(inspector) === `${String(largest)} B`,
    "the inspector keeps the row's sort",
  );
  check(inspector.querySelectorAll("li").length === 60, "the inspector draws every list item");
  check(
    inspector.querySelector(".MuiTablePagination-root"),
    "a table longer than a page has pagination",
  );
  passed.push("inspector pages the whole widget");
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await waitFor(() => !document.querySelector("[data-widget-inspector]"), "inspector closes");
  await waitFor(() => document.activeElement === open, "focus returns to Open");
  passed.push("Escape closes the inspector and restores focus");

  const phone: SurfaceProfile = {
    kind: "mobile",
    input: "touch",
    touchCapable: true,
    finePointer: false,
    hover: false,
  };
  render(375, fence(longWidget), false, phone);
  const phoneOpen = await waitFor(
    () => container.querySelector<HTMLElement>("[data-widget-open]"),
    "phone Open",
  );
  check(phoneOpen.getBoundingClientRect().width >= 44, "Open keeps a 44 px touch target");
  phoneOpen.click();
  const sheet = await waitFor(
    () => document.querySelector<HTMLElement>("[data-widget-inspector]"),
    "phone inspector",
  );
  check(sheet.closest("[data-detent-sheet]"), "a phone opens the inspector as a sheet");
  render(375, "done");
  await waitFor(() => !document.querySelector("[data-widget-inspector]"), "sheet unmounts");
  passed.push("phone inspector is a sheet");
  return passed;
}

/** Leaves the three contract examples mounted for screenshots. */
export function showWidgetGallery(): void {
  const container = document.createElement("div");
  document.body.append(container);
  flushSync(() =>
    createRoot(container).render(
      <BrowserProductTheme>
        <CssBaseline />
        <Box sx={{ p: 1.5, maxWidth: 860 }}>
          <Markdown text={[statusTable, comparison, approval].map(fence).join("\n")} />
        </Box>
      </BrowserProductTheme>,
    ),
  );
}

/** Leaves the long sortable widget mounted (optionally as a phone) for screenshots. */
export function showLongWidget(kind: "desktop" | "mobile" = "desktop"): void {
  const container = document.createElement("div");
  document.body.append(container);
  const surface: SurfaceProfile | null =
    kind === "mobile"
      ? { kind, input: "touch", touchCapable: true, finePointer: false, hover: false }
      : null;
  flushSync(() =>
    createRoot(container).render(
      <BrowserProductTheme>
        <CssBaseline />
        <SurfaceContext.Provider value={surface}>
          <Box sx={{ p: 1.5, maxWidth: 860 }}>
            <Markdown text={fence(longWidget)} />
          </Box>
        </SurfaceContext.Provider>
      </BrowserProductTheme>,
    ),
  );
}

/** Leaves a published picture widget mounted for screenshots. */
export function showPictureWidget(): void {
  const container = document.createElement("div");
  document.body.append(container);
  const parsed = parseWidgetValue(pictureWidget);
  if (!parsed.ok) throw new Error(parsed.error);
  flushSync(() =>
    createRoot(container).render(
      <BrowserProductTheme>
        <CssBaseline />
        <Box sx={{ p: 1.5, maxWidth: 760 }}>
          <WidgetView document={parsed.document} verified handle="w3" updatedAtMs={Date.now()} />
        </Box>
      </BrowserProductTheme>,
    ),
  );
}

/** Leaves the decision widget mounted (with a fixture Controller) for screenshots. */
export function showDecisionWidget(): void {
  const parsed = parseWidgetValue(decisionWidget);
  if (!parsed.ok) throw new Error(parsed.error);
  setInteractionTransport(async (_session, _widget, request) => ({
    status: 200,
    body: {
      message: `Widget #w9 “Cleanup” (revision 3), Which cache may be removed?: ${request.values.join("; ")}`,
      message_sha256: "h",
    },
  }));
  const container = document.createElement("div");
  document.body.append(container);
  flushSync(() =>
    createRoot(container).render(
      <SurfaceContext.Provider value={DESKTOP}>
        <BrowserProductTheme>
          <CssBaseline />
          <Box sx={{ p: 1.5, maxWidth: 760 }}>
            <WidgetView
              document={parsed.document}
              verified
              handle="w9"
              updatedAtMs={Date.now()}
              interaction={{
                sessionId: "s",
                widgetId: "w",
                revision: 3,
                closed: false,
                decided: {
                  yes: { labels: ["Approve"], chosen: true, atMs: 1 },
                  no: { labels: ["Approve"], chosen: false, atMs: 1 },
                },
              }}
            />
          </Box>
        </BrowserProductTheme>
      </SurfaceContext.Provider>,
    ),
  );
}
