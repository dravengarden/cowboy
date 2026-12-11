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
const child = "rename-child";
const row = (key: string) => document.querySelector<HTMLElement>(`[data-desktop-item="${key}"]`);
const slot = (key: string, surface = "sidebar") =>
  document.querySelector<HTMLElement>(
    `[data-rename-key="${key}"][data-rename-surface="${surface}"]`,
  );
const field = () => document.querySelector<HTMLInputElement>("[data-rename-input]");
const fieldSlot = () => field()?.closest<HTMLElement>("[data-rename-key]");
const action = (reason: "save" | "cancel") =>
  document.querySelector<HTMLButtonElement>(`[data-rename-action="${reason}"]`);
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
    `${message}; focus=${document.activeElement?.outerHTML.slice(0, 300)}; slot=${fieldSlot()?.dataset.renameKey}/${fieldSlot()?.dataset.renameSurface}; peek=${JSON.stringify(peekDiagnostic())}`,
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
    () => fieldSlot() === target() && document.activeElement === field(),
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

function sameRect(before: DOMRect, after: DOMRect) {
  return [before.left, before.top, before.width, before.height].every(
    (value, index) =>
      Math.abs(value - [after.left, after.top, after.width, after.height][index]!) < 0.5,
  );
}

function checkSidebarFrame(owner: HTMLElement, input: HTMLInputElement) {
  const frame = input.closest<HTMLElement>("[data-rename-frame]");
  check(frame, "sidebar rename has one framed editor");
  const bounds = frame.getBoundingClientRect();
  const item = owner.getBoundingClientRect();
  const right = item.right - parseFloat(getComputedStyle(owner).paddingRight);
  check(
    Math.abs(bounds.right - right) < 1 &&
      bounds.top >= item.top &&
      bounds.bottom <= item.bottom + 0.5,
    `editor occupies the usable row without overlap: frame=${JSON.stringify(bounds.toJSON())}; row=${JSON.stringify(item.toJSON())}`,
  );
  for (const glyph of owner.querySelectorAll(
    "[data-desktop-row-leading], [data-desktop-provider-icon], [data-desktop-folder-icon], [data-session-child-glyph]",
  )) {
    check(
      glyph.getBoundingClientRect().right <= bounds.left + 0.5,
      "leading glyphs stay outside the editor",
    );
  }
  check(
    getComputedStyle(frame).boxShadow.includes("inset") &&
      parseFloat(getComputedStyle(input).paddingLeft) > 0 &&
      input.offsetHeight > parseFloat(getComputedStyle(input).lineHeight),
    "clip-safe focus frame and comfortable text padding",
  );
  check(
    !input.spellcheck &&
      input.autocomplete === "off" &&
      input.getAttribute("autocorrect") === "off" &&
      !input.name,
    "names do not offer browser text suggestions",
  );
  check(
    getComputedStyle(fieldSlot()!.querySelector("[data-rename-label]")!).visibility === "hidden",
    "resting label is not painted under the editor",
  );
  for (const reason of ["save", "cancel"] as const) {
    const button = action(reason);
    check(button && frame.contains(button) && visible(button), `in-frame ${reason} action`);
    const rect = button.getBoundingClientRect();
    check(
      rect.left >= bounds.left &&
        rect.right <= bounds.right + 0.5 &&
        rect.top >= bounds.top &&
        rect.bottom <= bounds.bottom + 0.5,
      `${reason} stays inside the editor frame`,
    );
    check(
      button.querySelector("[data-ui-keycap]")?.getAttribute("data-shortcut-state") !== "inactive",
      `${reason} keycap belongs to the active editor`,
    );
  }
  check(
    !document.querySelector("[data-ui-context-dock][aria-label='Rename actions']"),
    "no detached rename action dock",
  );
  check(
    !visible(owner.querySelector("[data-sidebar-peek-toggle]")) &&
      !document.querySelector("[data-sidebar-peek-card]"),
    "rename has exclusive ownership of the row lane and joined Peek",
  );
  if (owner.querySelector("[data-desktop-row-facts]")) {
    const text = input.getBoundingClientRect();
    check(
      text.width >= bounds.width - 3 &&
        text.height > parseFloat(getComputedStyle(input).lineHeight),
      "Session input owns the full frame width",
    );
    check(
      action("save")!.getBoundingClientRect().top >= text.bottom - 0.5,
      "hints use the meta line",
    );
    check(
      getComputedStyle(owner.querySelector("[data-desktop-row-facts]")!).visibility === "hidden",
      "old meta line yields to the editor",
    );
  }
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
  const before = target.getBoundingClientRect();
  const rowBefore = currentOwner()!.getBoundingClientRect();
  const siblingKeys = () =>
    Array.from(currentOwner()!.parentElement!.children)
      .filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement && element.hasAttribute("data-desktop-item"),
      )
      .map((element) => element.dataset.desktopItem);
  const keysBefore = siblingKeys();
  const list = currentOwner()!.closest("ul");
  const scrollBefore = list?.scrollTop;
  const neighbour = currentOwner()!.nextElementSibling;
  const neighbourBefore = neighbour?.getBoundingClientRect();
  key("i", "KeyI");
  const input = await editing(() => slot(keyName, surface), original);
  const rowAfter = currentOwner()!.getBoundingClientRect();
  check(
    sameRect(rowBefore, rowAfter),
    `stable row: ${keyName}; before=${JSON.stringify(rowBefore.toJSON())}; after=${JSON.stringify(rowAfter.toJSON())}; rows before=${JSON.stringify(keysBefore)} after=${JSON.stringify(siblingKeys())}; scrollTop=${scrollBefore}->${list?.scrollTop}`,
  );
  if (neighbourBefore && neighbour?.isConnected)
    check(
      sameRect(neighbourBefore, neighbour.getBoundingClientRect()),
      "neighbouring row does not move",
    );
  if (surface === "sidebar") checkSidebarFrame(currentOwner()!, input);
  else
    check(
      sameRect(before, slot(keyName, surface)!.getBoundingClientRect()),
      "tab title geometry stays fixed",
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
    () => slot(session) && fieldSlot() === slot(session),
    "palette reveals Rename Session row",
  );
  await editing(() => slot(session), "Rename me");
  key("Escape");
  await waitFor(() => !field(), "palette rename cancelled");
  // The tab/session stream and Draft library hydrate independently. A
  // late Draft belongs above the session and inserts a 30px row. Measure
  // rename geometry only once the fixture's complete tree has arrived.
  await waitFor(
    () => [folder, draft, session, child].every((keyName) => visible(row(keyName))),
    "initial fixture sidebar rows hydrated",
    30000,
  );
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

function textWidth(input: HTMLInputElement) {
  const style = getComputedStyle(input);
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = style.font;
  return (
    context.measureText(input.value).width +
    parseFloat(style.paddingLeft) +
    parseFloat(style.paddingRight)
  );
}

async function shortAndLongTitles(probe: Probe) {
  check(
    row(session)!.closest("[data-desktop-pane='sessions']")!.getBoundingClientRect().width <= 241,
    "exercise the narrow 240px sidebar",
  );
  const saved = "Pinned browser title";
  const short = "Construct";
  const long =
    "Construct a workspace with a deliberately long title that must scroll inside its editor";
  let input = await start(session, saved);
  type(input, short);
  action("save")!.click();
  await waitFor(() => !field() && !pending() && slot(session)?.textContent === short, "mouse Save");
  input = await start(session, short);
  const bounds = input.getBoundingClientRect();
  check(input.clientWidth > textWidth(input), "the whole short title and padding fit");
  type(input, long);
  check(
    sameRect(bounds, input.getBoundingClientRect()),
    "typing a long title does not resize the field",
  );
  const count = probe.writes.length;
  action("cancel")!.click();
  await waitFor(() => !field(), "mouse Cancel");
  check(
    probe.writes.length === count && slot(session)?.textContent === short,
    "pointer cancel cannot save on blur",
  );
  input = await start(session, short);
  type(input, long);
  key("Enter");
  await waitFor(
    () => !field() && !pending() && slot(session)?.textContent === long,
    "store long name",
  );
  input = await start(session, long);
  check(
    sameRect(bounds, input.getBoundingClientRect()),
    "stored title length does not determine editor width",
  );
  check(textWidth(input) > input.clientWidth, "long title overflows the native field, not its row");
  input.setSelectionRange(long.length, long.length);
  input.scrollLeft = input.scrollWidth;
  check(
    input.scrollLeft > 0 && input.value === long,
    "the full title remains editable by native horizontal scrolling",
  );
  type(input, saved);
  row(folder)!.focus({ preventScroll: true });
  await waitFor(
    () => !field() && !pending() && slot(session)?.textContent === saved,
    "changed blur saves",
  );
  check(document.activeElement === row(folder), "blur never steals destination focus");
}

async function folderValidation(probe: Probe) {
  const input = await start(folder, "Fixture folder");
  const writes = probe.writes.length;
  type(input, "x".repeat(81));
  key("Enter");
  await waitFor(() => input.getAttribute("aria-invalid") === "true", "in-frame validation");
  const alert = input.closest("[data-rename-frame]")!.querySelector("[role=alert]");
  check(
    field() === input &&
      document.activeElement === input &&
      probe.writes.length === writes &&
      input.getAttribute("aria-invalid") === "true" &&
      alert?.textContent === "Enter a valid name." &&
      input.getAttribute("aria-errormessage") === alert.id,
    "validation stays in the editor and retains the invalid text",
  );
  key("Escape");
  await waitFor(() => !field(), "cancel invalid name");
  check(
    probe.writes.length === writes && slot(folder)?.textContent === "Fixture folder",
    "invalid cancel does not write",
  );
}

async function otherTitles() {
  for (const [keyName, original, name, surface] of [
    [folder, "Fixture folder", "Pinned folder", "sidebar"],
    [draft, "Fixture draft", "Pinned draft", "sidebar"],
    [child, "Worker", "Pinned child", "sidebar"],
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
  await shortAndLongTitles(probe);
  await folderValidation(probe);
  await otherTitles();
  await refusedRename(probe);
  return [
    "palette reveal and full-width Session frame; optimistic label until exact receipt",
    "inline rename owns Escape before sticky Peek, without writing",
    "narrow sidebar: short and long titles share a stable editor; pointer save/cancel and blur",
    "invalid folder name stays in the framed editor without a write",
    "folder, Draft, attached child and work-tab inline title transactions",
    "addressed rejection, retained text, IME ownership and exact retry",
  ];
}
