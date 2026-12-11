/** Portable pinned-browser acceptance of the real inline rename owner.
 * Trusted platform text/IME input and the touch sheet remain independently
 * exercised by cdp-rename-acceptance.ts. */
interface Probe {
  held: boolean;
  rejectNext: boolean;
  writes: unknown[];
  ack(): void;
}

const session = "rename-session";
const folder = "folder:rename-folder";
const draft = "draft:rename-draft";
const row = (key: string) => document.querySelector<HTMLElement>(`[data-desktop-item="${key}"]`);
const slot = (key: string, surface = "sidebar") =>
  document.querySelector<HTMLElement>(
    `[data-rename-key="${key}"][data-rename-surface="${surface}"]`,
  );
const field = () => document.querySelector<HTMLInputElement>("[data-rename-input]");
const pending = () => document.querySelector("[data-rename-pending]");
const peek = () => document.querySelector("[data-sidebar-peek-toggle]");
const peekInfo = () => document.querySelector("[data-ui-context-dock-info]");
const failure = () => document.querySelector<HTMLElement>("[data-rename-failure]");

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 40));

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function peekDiagnostic() {
  const owner = row(session);
  const card = document.querySelector<HTMLElement>("[data-sidebar-peek-card]");
  return {
    viewport: [innerWidth, innerHeight],
    row: owner?.getBoundingClientRect().toJSON(),
    list: owner?.closest("ul")?.getBoundingClientRect().toJSON(),
    card: card?.getBoundingClientRect().toJSON(),
    side: card?.dataset.sidebarPeekPlacement,
    compact: card?.hasAttribute("data-sidebar-peek-footer-only"),
    details: peekInfo()?.getBoundingClientRect().toJSON(),
    footer: card?.querySelector("[data-sidebar-peek-footer]")?.getBoundingClientRect().toJSON(),
    visibility: card && getComputedStyle(card).visibility,
    actions:
      card &&
      [...card.querySelectorAll("[data-ui-context-dock-action]")].map((button) => {
        const r = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        return [
          button.getAttribute("data-ui-context-dock-action"),
          r.left,
          r.top,
          r.width,
          style.paddingLeft,
          style.gap,
        ];
      }),
    pressed: peek()?.getAttribute("aria-pressed"),
    preference: localStorage.getItem("cowboy:sidebar-peek"),
  };
}

async function waitFor(condition: () => unknown, message: string, timeout = 10000) {
  const deadline = performance.now() + timeout;
  while (!condition() && performance.now() < deadline) await tick();
  check(
    condition(),
    `${message}; focus=${document.activeElement?.outerHTML.slice(0, 300)}; slot=${field()?.parentElement?.dataset.renameKey}/${field()?.parentElement?.dataset.renameSurface}; peek=${JSON.stringify(peekDiagnostic())}`,
  );
}

function key(value: string, code = value, extra: KeyboardEventInit = {}) {
  const init = { key: value, code, bubbles: true, cancelable: true, ...extra };
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", init));
  document.activeElement?.dispatchEvent(new KeyboardEvent("keyup", init));
}

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function visible(element: Element | null) {
  return (
    !!element?.getClientRects().length &&
    getComputedStyle(element).visibility === "visible" &&
    !element.closest("[hidden],[aria-hidden=true]")
  );
}

async function editing(target: () => HTMLElement | null, original: string) {
  await waitFor(
    () => field()?.parentElement === target() && document.activeElement === field(),
    `inline editor focus for ${target()?.dataset.renameKey}/${target()?.dataset.renameSurface}`,
  );
  const input = field()!;
  check(!document.querySelector("[role=dialog]"), "rename must be inline, not a modal");
  check(
    input.value === original &&
      input.selectionStart === 0 &&
      input.selectionEnd === original.length,
    "title initially selected",
  );
  const style = getComputedStyle(target()!);
  const editor = getComputedStyle(input);
  check(
    [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight].join("|") ===
      [editor.fontFamily, editor.fontSize, editor.fontWeight, editor.lineHeight].join("|"),
    "inline title retains typography",
  );
  return input;
}

async function start(keyName: string, original: string, surface = "sidebar") {
  const currentOwner = () =>
    surface === "sidebar"
      ? row(keyName)
      : document.querySelector<HTMLElement>(`[data-desktop-tab="${keyName}"]`);
  const owner = currentOwner();
  const target = slot(keyName, surface);
  check(owner && target && visible(target), `visible title: ${keyName}`);
  owner.focus({ preventScroll: true });
  await waitFor(() => document.activeElement === currentOwner(), `focus ${keyName}/${surface}`);
  await tick();
  // The live sidebar can settle a deferred reorder at a focus handoff.
  // Measure the focused title immediately before the edit, so the check
  // isolates the rename transaction rather than the preceding navigation.
  const before = slot(keyName, surface)!.getBoundingClientRect();
  key("i", "KeyI");
  const input = await editing(() => slot(keyName, surface), original);
  const after = slot(keyName, surface)!.getBoundingClientRect();
  check(
    [before.left, before.top, before.width, before.height].every(
      (value, index) =>
        Math.abs(value - [after.left, after.top, after.width, after.height][index]!) < 0.5,
    ),
    `inline title geometry must not move: ${keyName}/${surface}; before=${JSON.stringify(before.toJSON())}; after=${JSON.stringify(after.toJSON())}`,
  );
  return input;
}

async function acknowledgedRename(probe: Probe) {
  const tab = document.querySelector<HTMLElement>(`[data-desktop-tab="${session}"]`);
  check(tab, "initial work tab");
  tab.focus();
  await tick();
  key(" ", "Space");
  await tick();
  key("k", "KeyK");
  await waitFor(() => document.querySelector("[data-desktop-palette] input"), "command palette");
  const search = document.querySelector<HTMLInputElement>("[data-desktop-palette] input")!;
  type(search, ">Rename Session");
  await waitFor(
    () =>
      document
        .querySelector("[data-desktop-palette] [aria-selected=true][data-ui-fuzzy-row]")
        ?.textContent?.includes("Rename Session"),
    "palette selects Rename Session",
  );
  key("Enter");
  await waitFor(
    () => slot(session) && field()?.parentElement === slot(session),
    "palette reveals Rename Session row",
  );
  await editing(() => slot(session), "Rename me");
  key("Escape");
  await waitFor(() => !field(), "palette rename cancelled");
  const input = await start(session, "Rename me");
  probe.held = true;
  type(input, "Pinned browser title");
  key("Enter");
  await waitFor(
    () =>
      !field() &&
      pending() &&
      slot(session)?.textContent === "Pinned browser title" &&
      probe.writes.length === 1,
    "optimistic title with its addressed pending receipt",
  );
  probe.ack();
  await waitFor(() => !pending(), "acknowledgement clears pending");
}

async function cancelWithPeek(probe: Probe) {
  row(session)!.focus();
  await tick();
  key("g", "KeyG");
  await tick();
  key("h", "KeyH");
  await waitFor(
    () => peek()?.getAttribute("aria-pressed") === "true" && visible(peekInfo()),
    "sidebar Peek",
  );
  const count = probe.writes.length;
  const input = await start(session, "Pinned browser title");
  check(
    !visible(peekInfo()) &&
      !visible(peek()) &&
      !document.querySelector("[data-sidebar-peek-footer]"),
    "inline editor owns its row, not Peek",
  );
  type(input, "jkir");
  key("Escape");
  await waitFor(
    () => !field() && peek()?.getAttribute("aria-pressed") === "true" && visible(peekInfo()),
    "pre-cancelled field Escape restores the sticky Peek",
  );
  check(
    probe.writes.length === count && slot(session)?.textContent === "Pinned browser title",
    "cancel does not write",
  );
  key("Escape");
  await waitFor(
    () => peek()?.getAttribute("aria-pressed") === "false" && !visible(peekInfo()),
    "Normal Escape closes Peek",
  );
}

async function otherTitles() {
  for (const [keyName, original, name, surface] of [
    [folder, "Fixture folder", "Pinned folder", "sidebar"],
    [draft, "Fixture draft", "Pinned draft", "sidebar"],
    [session, "Pinned browser title", "Pinned tab", "tab"],
  ] as const) {
    const input = await start(keyName, original, surface);
    type(input, name);
    key("Enter");
    await waitFor(
      () => !field() && !pending() && slot(keyName, surface)?.textContent === name,
      `acknowledged ${surface} title`,
    );
  }
}

async function refusedRename(probe: Probe) {
  const input = await start(session, "Pinned tab");
  probe.rejectNext = true;
  type(input, "Retained author text");
  key("Enter");
  await waitFor(
    () =>
      failure()?.textContent?.includes("Retained author text") &&
      slot(session)?.textContent === "Pinned tab",
    "rejected rename rolls back only its title and retains authored text",
  );
  const retry = [...failure()!.querySelectorAll("button")].find(
    (button) => button.textContent === "Retry",
  );
  check(retry, "retry action");
  retry.click();
  const retried = await editing(() => slot(session), "Retained author text");
  retried.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  const writes = probe.writes.length;
  key("Enter", "Enter", { isComposing: true });
  check(field() === retried && probe.writes.length === writes, "IME candidate Enter cannot save");
  retried.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  key("Enter");
  await waitFor(
    () => !field() && !failure() && slot(session)?.textContent === "Retained author text",
    "retry acknowledges exact authored title",
  );
}

export async function checkRenameBrowser(probe: Probe): Promise<string[]> {
  await waitFor(
    () => document.querySelector(`[data-desktop-tab="${session}"]`),
    "real App work tab",
    30000,
  );
  await acknowledgedRename(probe);
  await cancelWithPeek(probe);
  await otherTitles();
  await refusedRename(probe);
  return [
    "palette reveal and Session inline geometry; optimistic label until exact receipt",
    "inline rename owns Escape before sticky Peek, without writing",
    "folder, Draft and work-tab inline title transactions",
    "addressed rejection, retained text, IME ownership and exact retry",
  ];
}
