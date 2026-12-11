import { flushSync } from "react-dom";
import {
  PEEK_EXECUTION,
  PEEK_WORKSPACE,
  renderDesktopSidebarPreview,
} from "./desktopSidebarPreviewBrowserConformance";
import { checkBounds, rowPeekCard, rowPeekToggle } from "./desktopSidebarDockChecks";
import { sidebarPeekMode } from "./sidebarPeek";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function key(key: string, code = `Key${key.toUpperCase()}`, init: KeyboardEventInit = {}) {
  flushSync(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    ),
  );
}
const chord = (a: string, b: string) => {
  key(a);
  key(b);
};
function info(row: HTMLElement) {
  const detail = rowPeekCard(row)?.querySelector<HTMLElement>("[data-ui-context-dock-info]");
  return detail && getComputedStyle(detail).visibility === "visible" ? detail : null;
}
function action(row: HTMLElement) {
  return rowPeekToggle(row);
}
function pointerEnter(row: HTMLElement, from: HTMLElement) {
  const rect = row.getBoundingClientRect();
  const point = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  row.dispatchEvent(
    new PointerEvent("pointerover", {
      bubbles: true,
      pointerType: "mouse",
      relatedTarget: from,
      ...point,
    }),
  );
  row.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: from, ...point }));
}
function checkPath(card: HTMLElement, label: string, full: string) {
  const button = card.querySelector<HTMLButtonElement>(`[data-sidebar-copy-path="${label}"]`)!;
  check(
    button?.getAttribute("aria-label") === `Copy ${label}: ${full}`,
    `${label} lost its full accessible value`,
  );
  check(button.tabIndex === -1, "copy introduced a second focus plane");
  const text = button.querySelector<HTMLElement>("[data-sidebar-peek-path-text]")!;
  const halves = [...text.children] as HTMLElement[];
  check(
    halves.every(
      (half) =>
        getComputedStyle(half).whiteSpace === "nowrap" &&
        half.getBoundingClientRect().height <= parseFloat(getComputedStyle(half).lineHeight) + 1,
    ),
    `${label} wrapped`,
  );
  check(
    halves[0]!.scrollWidth > halves[0]!.clientWidth &&
      getComputedStyle(halves[0]!).textOverflow === "ellipsis",
    `${label} is not middle-truncated`,
  );
  check(
    halves[1]!.textContent && full.endsWith(halves[1]!.textContent),
    `${label} lost its suffix`,
  );
  return button;
}

function listGeometry(host: HTMLElement) {
  const list = host.querySelector("ul")!;
  return JSON.stringify([
    list.scrollTop,
    list.scrollHeight,
    list.scrollWidth,
    ...[...list.querySelectorAll<HTMLElement>("[data-desktop-item]")].map((row) => {
      const { left, top, width, height } = row.getBoundingClientRect();
      return [left, top, width, height];
    }),
  ]);
}

async function checkFocusedPeek(fixture: Awaited<ReturnType<typeof renderDesktopSidebarPreview>>) {
  const { row, host, commands } = fixture;
  const parent = row("sidebar-parent"),
    quiet = row("sidebar-quiet");
  parent.focus();
  await sleep(200);
  check(
    !rowPeekCard(parent) &&
      action(parent)?.getAttribute("aria-pressed") === "false" &&
      action(parent)?.getAttribute("aria-expanded") === "false" &&
      action(parent)?.closest("[data-desktop-row-facts]") &&
      !parent.querySelector("[data-desktop-row-line='title'] [data-sidebar-peek-toggle]"),
    "focus must begin with only the inline gh hint",
  );
  await sleep(600);
  check(!info(parent), "keyboard focus alone expanded the details");
  key("j");
  await sleep(120);
  check(
    document.activeElement === quiet && action(quiet) && !action(parent) && !rowPeekCard(quiet),
    "j did not hand the collapsed gh hint to the next row",
  );
  key("k");
  await sleep(120);
  check(document.activeElement === parent && !info(parent), "k changed focus to a rich card");
  check(
    getComputedStyle(parent.querySelector<HTMLElement>("[data-child-fold-slot]")!).display !==
      "none",
    "focused parent lost its za slot",
  );
  const geometry = listGeometry(host);
  key("g");
  check(!sidebarPeekMode.get(), "g alone toggled peek");
  key("h");
  await sleep(200);
  const card = info(parent);
  check(
    card &&
      action(parent)?.getAttribute("aria-pressed") === "true" &&
      action(parent)?.getAttribute("aria-expanded") === "true",
    "gh did not open peek",
  );
  check(listGeometry(host) === geometry, "gh reflowed the list");
  checkBounds(host);
  check(
    rowPeekCard(parent)?.querySelector("[data-sidebar-peek-footer]") &&
      !rowPeekCard(parent)?.querySelector("[data-sidebar-peek-toggle]"),
    "details and footer did not share a single card (or duplicated gh)",
  );
  check(
    card.textContent?.includes("opus · high · OVH → Hawk"),
    "Run did not combine model, effort and route",
  );
  const labels = [...card.querySelectorAll("dt")].map((dt) => dt.textContent);
  check(
    !labels.some((label) =>
      [
        "Status",
        "Provider",
        "Model",
        "Machine route",
        "Linked attention",
        "Linked forks",
        "Linked running",
        "Linked workers",
      ].includes(label ?? ""),
    ),
    "duplicate or split facts remain",
  );
  check(
    card.textContent?.includes("2 linked · 1 running · 1 worker · 1 fork") &&
      !card.textContent?.includes("0 need attention"),
    "linked facts not dense/zero-free",
  );
  const source = checkPath(card, "Workspace", PEEK_WORKSPACE);
  const execution = checkPath(card, "Execution directory", PEEK_EXECUTION);
  for (const copy of [source, execution]) {
    flushSync(() =>
      copy.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" })),
    );
    check(info(parent), "pointerdown dismissed the copy target before click");
    flushSync(() => copy.click());
  }
  await sleep(50);
  check(
    commands.includes(`copy:${PEEK_WORKSPACE}`) && commands.includes(`copy:${PEEK_EXECUTION}`),
    "copy did not use exact full paths",
  );
  check(document.activeElement === parent, "copy stole sidebar focus");
  key("j");
  await sleep(120);
  check(
    document.activeElement === quiet && info(quiet) && !rowPeekCard(parent),
    "peek did not follow j",
  );
  check(listGeometry(host) === geometry, "sticky j reflowed or jumped the list");
  key("k");
  await sleep(120);
  check(document.activeElement === parent && info(parent), "peek did not follow k");
  check(listGeometry(host) === geometry, "sticky k reflowed or jumped the list");
  check(localStorage.getItem("cowboy:sidebar-peek") === "1", "peek was not persisted");
  chord("g", "h");
  await sleep(120);
  check(
    !rowPeekCard(parent) && action(parent)?.getAttribute("aria-expanded") === "false",
    "gh did not collapse to its row hint",
  );
  // Here is a discovery/click affordance, not a second leader dispatch.
  key(" ", "Space");
  await sleep(260);
  const entry = document.querySelector<HTMLElement>(
    '[data-desktop-leader-menu] [data-leader-entry="gh"]',
  );
  check(
    entry?.parentElement?.parentElement?.textContent?.includes("Here"),
    "peek missing from which-key Here",
  );
  flushSync(() => entry!.click());
  await sleep(200);
  check(sidebarPeekMode.get() && info(parent), "which-key click did not share the toggle");
  key("Escape", "Escape");
  await sleep(120);
  check(
    !sidebarPeekMode.get() &&
      !rowPeekCard(parent) &&
      action(parent)?.getAttribute("aria-pressed") === "false",
    "first Esc did not close only peek",
  );
  key("Escape", "Escape");
  await sleep(120);
  check(
    !action(parent) && !rowPeekCard(parent),
    "second Esc did not keep existing Layer T dismissal",
  );
  host.focus();
  parent.focus();
  key("g");
  quiet.focus();
  key("h");
  check(!sidebarPeekMode.get(), "g prefix survived a different row focus");
  chord("g", "g");
  check(document.activeElement === row("folder:sidebar-cardea"), "peek stole gg");
}

async function checkPointerPeek(fixture: Awaited<ReturnType<typeof renderDesktopSidebarPreview>>) {
  const { row, host } = fixture;
  const parent = row("sidebar-parent"), folder = row("folder:sidebar-cardea");
  host.focus();
  const geometry = listGeometry(host);
  await sleep(450);
  pointerEnter(parent, host);
  await sleep(160);
  check(action(parent) && !rowPeekCard(parent), "pointer did not reveal the inline gh hint first");
  await sleep(1500);
  check(
    action(parent)?.getAttribute("aria-expanded") === "false" &&
      !rowPeekCard(parent) &&
      !sidebarPeekMode.get() &&
      document.activeElement === host,
    "long rested hover must never expand the card or move focus",
  );
  flushSync(() => action(parent)!.click());
  await sleep(200);
  const opened = rowPeekCard(parent);
  check(
    sidebarPeekMode.get() && info(parent) && document.activeElement === parent,
    "pointer toggle did not enable sticky Peek on the real cursor",
  );
  check(listGeometry(host) === geometry, "pointer Peek reflowed the list");
  pointerEnter(folder, parent);
  await sleep(1500);
  check(
    rowPeekCard(parent) === opened &&
      info(parent) &&
      document.activeElement === parent &&
      action(folder)?.getAttribute("aria-pressed") === "false" &&
      action(folder)?.getAttribute("aria-expanded") === "false" &&
      !rowPeekCard(folder),
    "sticky Peek must stay with its cursor, not a rested hover on another row",
  );
  flushSync(() => action(folder)!.click());
  await sleep(200);
  check(
    sidebarPeekMode.get() && document.activeElement === folder && info(folder) && !rowPeekCard(parent),
    "clicking another row's toggle must transfer the sticky card and cursor",
  );
  host.focus();
  await sleep(450);
  pointerEnter(parent, host);
  await sleep(1500);
  check(
    sidebarPeekMode.get() &&
      action(parent)?.getAttribute("aria-pressed") === "false" &&
      action(parent)?.getAttribute("aria-expanded") === "false" &&
      !document.querySelector("[data-sidebar-peek-card]") &&
      document.activeElement === host,
    "an enabled preference without a keyboard cursor must not expand on hover",
  );
  flushSync(() => action(parent)!.click());
  await sleep(200);
  check(
    sidebarPeekMode.get() && info(parent) && document.activeElement === parent,
    "clicking a collapsed hover toggle must open Peek even with a saved preference",
  );
  flushSync(() => action(parent)!.click());
  await sleep(120);
  check(
    !sidebarPeekMode.get() &&
      !rowPeekCard(parent) &&
      action(parent)?.getAttribute("aria-pressed") === "false",
    "pointer toggle did not collapse the card",
  );
  parent.focus();
  chord("g", "h");
  key("l");
  await sleep(180);
  key("j");
  await sleep(180);
  const child = document.activeElement as HTMLElement;
  check(
    child.hasAttribute("data-session-child-row") && info(child),
    "peek did not follow the expanded linked child",
  );
  key("h");
  key("h");
  await sleep(120);
  check(
    document.activeElement === parent && !fixture.host.querySelector("[data-session-child-row]"),
    "linked fold did not collapse under the cursor",
  );
  const fold = parent.querySelector<HTMLElement>("[data-session-child-fold]")!;
  for (const [a, b, expected] of [
    ["z", "a", true],
    ["z", "c", false],
    ["z", "o", true],
    ["z", "a", false],
  ] as const) {
    chord(a, b);
    check(
      fold.getAttribute("aria-expanded") === String(expected) && document.activeElement === parent,
      `${a}${b} did not fold in place`,
    );
  }
}

async function checkFlippedPeek(fixture: Awaited<ReturnType<typeof renderDesktopSidebarPreview>>) {
  const { host, row } = fixture;
  const parent = row("sidebar-parent");
  const quiet = row("sidebar-quiet");
  // Keep enough above the anchor for the rich board, but not below it.
  sidebarPeekMode.set(false);
  await fixture.placeNearBottom("sidebar-quiet");
  const before = listGeometry(host);
  check(!rowPeekCard(quiet), "collapsed row unexpectedly expanded");
  const keys = () =>
    [...host.querySelectorAll("[data-desktop-status-hints-slot] kbd")].map(
      (cap) => cap.textContent,
    );
  check(
    keys().includes("R") && keys().includes("F"),
    "collapsed verbs are missing from the status strip",
  );
  flushSync(() => action(quiet)!.click());
  await sleep(200);
  check(
    info(quiet) && rowPeekCard(quiet)?.dataset.sidebarPeekPlacement === "top",
    "Peek did not flip above its row",
  );
  checkBounds(host);
  check(listGeometry(host) === before, "flipped card reflowed the list");
  check(
    !keys().includes("R") && !keys().includes("F") && keys().includes("N"),
    "expanded footer duplicated row shortcut hints in the status strip",
  );
  key("o");
  await sleep(120);
  check(
    !action(quiet) && !rowPeekCard(quiet) && sidebarPeekMode.get(),
    "Order mode must hide Peek without changing the preference",
  );
  key("Escape", "Escape");
  await sleep(180);
  check(info(quiet) && sidebarPeekMode.get(), "first Escape must unwind Order before Peek");
  key("Escape", "Escape");
  await sleep(120);
  check(
    !rowPeekCard(quiet) && keys().includes("R") && keys().includes("F"),
    "collapsed row verbs did not return to the foot strip",
  );
  // Move to a folder and confirm its details and actions remain one owner.
  host.style.height = "640px";
  row("folder:sidebar-cardea").focus();
  chord("g", "h");
  await sleep(180);
  const folder = row("folder:sidebar-cardea");
  check(
    info(folder)?.textContent?.includes("Project") &&
      rowPeekCard(folder)?.querySelector("[data-sidebar-peek-footer]"),
    "folder details/footer were lost",
  );
  checkBounds(host);
  key("Escape", "Escape");
  parent.focus();
}

export async function runDesktopSidebarPeekBrowserConformance(): Promise<string[]> {
  const previous = sidebarPeekMode.get();
  sidebarPeekMode.set(false);
  const fixture = await renderDesktopSidebarPreview(false, true);
  try {
    await checkFocusedPeek(fixture);
    await checkPointerPeek(fixture);
    await checkFlippedPeek(fixture);
    return [
      "inline gh focus, joined card without list reflow, sticky j/k, Here toggle, Esc unwind and gg coexistence",
      "long rested hover stays collapsed; explicit click expands; sticky Peek ignores hover and transfers only with the cursor",
      "dense run/linked facts, single-line paths and exact copy without focus theft",
      "linked children follow Peek; za/zo/zc/l/h fold without activating the parent",
    ];
  } finally {
    fixture.cleanup();
    sidebarPeekMode.set(previous);
  }
}
