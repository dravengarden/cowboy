import type { Envelope } from "../../protocol";

const MESSAGES = [
  {
    prompt: "Summarize the consistency check.",
    markdown:
      "The consistency check is complete.\n\n## **Replication summary**\n\nAll retained records agree with the source.",
    title: "Replication summary",
  },
  {
    prompt: "What is the release status?",
    markdown: "**Release verification** is green.\n\nThe [test report](report.md) is ready.",
    title: "Release verification is green.",
  },
  {
    prompt: "Describe the next steps.",
    markdown:
      "## Browser acceptance and keyboard navigation regression evidence\n\nCheck light and dark, then record the results.",
    title: "Browser acceptance and keyboard navigation regression evidence",
  },
] as const;

export function messageDocFixtureTranscript(sessionId: string): Envelope[] {
  return MESSAGES.flatMap(({ prompt, markdown }, index): Envelope[] => [
    {
      session_id: sessionId,
      seq: index * 3 + 1,
      kind: "update",
      update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: prompt } },
    },
    {
      session_id: sessionId,
      seq: index * 3 + 2,
      kind: "update",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: `fixture-message-${index}`,
        content: { type: "text", text: markdown },
      },
    },
    { session_id: sessionId, seq: index * 3 + 3, kind: "turn_end", stop_reason: "end_turn" },
  ]);
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until<T>(read: () => T | false | null | undefined, label: string): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = read();
    if (value) return value;
    await delay(25);
  }
  throw new Error(`Message documents: timed out waiting for ${label}`);
}

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(`Message documents: ${message}`);
}

function focusDockAction(row: HTMLElement) {
  const anchor = row.querySelector<HTMLElement>("[data-ui-context-dock-anchor]");
  const dock = document.querySelector<HTMLElement>(
    `[data-ui-context-dock="focus"][data-ui-context-dock-id="${anchor?.dataset.uiContextDockId}"]`,
  );
  return dock && getComputedStyle(dock).visibility === "visible"
    ? dock.querySelector<HTMLButtonElement>('[data-ui-context-dock-action="L"]')
    : null;
}

const OPEN_LABEL = "Open this message as a document (L)";
const cursorAction = (container: HTMLElement) =>
  container.querySelector<HTMLButtonElement>(
    `[data-reader-cursor-controls] [aria-label="${OPEN_LABEL}"]`,
  );

/** Exercise the actual stage and both message-action surfaces. The fixture
 * remains on Main with its three documents open, for screenshot acceptance. */
export async function runMessageDocBrowserChecks(
  container: HTMLElement,
  sessionId: string,
): Promise<string[]> {
  const rowFor = (index: number) =>
    container.querySelector<HTMLElement>(
      `[data-transcript-session="${sessionId}"] [data-key="${index * 3 + 2}"]`,
    );
  const main = () => container.querySelector<HTMLButtonElement>("[data-main-work-tab] button");
  const selectMessage = async (index: number) => {
    if (!rowFor(index)) {
      (await until(main, "Main tab")).click();
    }
    const row = await until(() => rowFor(index), `message ${index + 1}`);
    row.scrollIntoView({ block: "center" });
    row.click();
    await until(
      () => row.dataset.readerFocusedMessage === "true" && !!cursorAction(container),
      "message cursor",
    );
    return row;
  };
  const tabFor = (index: number) =>
    container.querySelector<HTMLElement>(
      `[data-ui-tab="reply:${sessionId}:${index * 3 + 2}"] [role="tab"]`,
    );
  const assertOpened = async (index: number) => {
    const { title } = MESSAGES[index]!;
    const tab = await until(
      () => {
        const node = tabFor(index);
        return node?.getAttribute("aria-selected") === "true" && node;
      },
      `active document ${index + 1}`,
    );
    check(
      tab.getAttribute("title") === title && tab.textContent?.includes(title),
      `wrong title for document ${index + 1}: ${tab.getAttribute("title")}`,
    );
    await until(
      () => container.querySelector("[data-ui-doc-review]")?.textContent?.includes(title),
      "originating document reader",
    );
  };

  const first = await selectMessage(0);
  const rowAction = await until(() => focusDockAction(first), "Open as document row action");
  check(rowAction.getAttribute("aria-label") === OPEN_LABEL, "row action accessible name");
  for (const action of [rowAction, cursorAction(container)]) {
    check(
      action && action.querySelector('[data-testid="DescriptionOutlinedIcon"]') && !action.disabled,
      "document glyph and enabled action",
    );
    check(action.querySelector("kbd")?.textContent === "L", "L keycap");
  }
  rowAction.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
  await until(
    () =>
      document.querySelector("[data-ui-context-dock-caption]")?.textContent === "Open as doc · L",
    "short document caption",
  );
  rowAction.click();
  await assertOpened(0);

  const second = await selectMessage(1);
  second.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "L",
      code: "KeyL",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await assertOpened(1);

  await selectMessage(2);
  (await until(() => cursorAction(container), "reader dock action")).click();
  await assertOpened(2);

  // The adaptive allocator may fold tabs on this viewport. Every menu entry
  // uses the same full title as its work tab, including the hover hint.
  const width = container.style.width;
  container.style.width = "420px";
  const overflow = await until(
    () => container.querySelector<HTMLButtonElement>('[data-ui-tab-overflow="t2"]'),
    "work tab overflow",
  );
  overflow.click();
  const menu = await until(
    () => document.querySelector("[data-ui-tab-overflow-menu]"),
    "overflow menu",
  );
  const entries = [...menu.querySelectorAll('[role="menuitem"][title]')];
  for (const { title } of MESSAGES) {
    check(
      entries.some(
        (entry) => entry.textContent?.includes(title) && entry.getAttribute("title") === title,
      ),
      `missing full overflow title: ${title}`,
    );
  }
  (
    entries.find((entry) => entry.getAttribute("title") === MESSAGES[0].title) as HTMLElement
  ).click();
  await assertOpened(0);
  await until(() => !document.querySelector("[data-ui-tab-overflow-menu]"), "closed overflow menu");
  container.style.width = width;
  await selectMessage(1);
  return [
    "The row ContextDock uses a document glyph, Open as doc caption and L",
    "The row action, Shift+L and reader dock open three distinct message documents",
    "Tab and overflow entries retain their complete, content-derived titles and select the originating message",
  ];
}
