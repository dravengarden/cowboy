import { flushSync } from "react-dom";
import {
  PEEK_EXECUTION,
  PEEK_WORKSPACE,
  renderDesktopSidebarPreview,
} from "./desktopSidebarPreviewBrowserConformance";
import { rowDock } from "./desktopSidebarDockChecks";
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
  const detail = rowDock(row)?.querySelector<HTMLElement>("[data-ui-context-dock-info]");
  return detail && detail.getClientRects().length ? detail : null;
}
function action(row: HTMLElement) {
  return rowDock(row)?.querySelector<HTMLButtonElement>('[data-ui-context-dock-action="gh"]');
}
function pointerEnter(row: HTMLElement, from: HTMLElement) {
  row.dispatchEvent(
    new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", relatedTarget: from }),
  );
  row.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: from }));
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

async function checkFocusedPeek(fixture: Awaited<ReturnType<typeof renderDesktopSidebarPreview>>) {
  const { row, host, commands } = fixture;
  const parent = row("sidebar-parent"),
    quiet = row("sidebar-quiet");
  parent.focus();
  await sleep(200);
  check(
    rowDock(parent) && !info(parent) && action(parent)?.getAttribute("aria-pressed") === "false",
    "focus must begin slim",
  );
  await sleep(600);
  check(!info(parent), "keyboard focus alone fused the details");
  key("j");
  await sleep(120);
  check(
    document.activeElement === quiet && rowDock(quiet) && !info(quiet),
    "j changed focus to a rich dock",
  );
  key("k");
  await sleep(120);
  check(document.activeElement === parent && !info(parent), "k changed focus to a rich dock");
  check(
    getComputedStyle(parent.querySelector<HTMLElement>("[data-child-fold-slot]")!).display !==
      "none",
    "focused parent lost its za slot",
  );
  key("g");
  check(!sidebarPeekMode.get(), "g alone toggled peek");
  key("h");
  await sleep(200);
  const card = info(parent);
  check(card && action(parent)?.getAttribute("aria-pressed") === "true", "gh did not open peek");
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
    document.activeElement === quiet && info(quiet) && !rowDock(parent),
    "peek did not follow j",
  );
  key("k");
  await sleep(120);
  check(document.activeElement === parent && info(parent), "peek did not follow k");
  check(localStorage.getItem("cowboy:sidebar-peek") === "1", "peek was not persisted");
  chord("g", "h");
  await sleep(120);
  check(!info(parent) && rowDock(parent), "gh did not close to the slim dock");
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
    !sidebarPeekMode.get() && !info(parent) && rowDock(parent),
    "first Esc did not close only peek",
  );
  key("Escape", "Escape");
  await sleep(120);
  check(!rowDock(parent), "second Esc did not keep existing dock dismissal");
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
  const parent = row("sidebar-parent");
  host.focus();
  await sleep(450);
  pointerEnter(parent, host);
  await sleep(160);
  check(rowDock(parent) && !info(parent), "pointer did not reveal the slim dock first");
  await sleep(460);
  check(info(parent), "full pointer dwell did not reveal information");
  flushSync(() => action(parent)!.click());
  await sleep(120);
  check(sidebarPeekMode.get() && info(parent), "pointer toggle did not enable sticky peek");
  host.focus();
  await sleep(450);
  pointerEnter(parent, host);
  await sleep(160);
  check(info(parent), "enabled peek did not fuse at the first hover reveal");
  flushSync(() => action(parent)!.click());
  await sleep(120);
  check(
    !sidebarPeekMode.get() && !info(parent) && rowDock(parent),
    "pointer toggle did not close the info zone",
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

export async function runDesktopSidebarPeekBrowserConformance(): Promise<string[]> {
  const previous = sidebarPeekMode.get();
  sidebarPeekMode.set(false);
  const fixture = await renderDesktopSidebarPreview(false, true);
  try {
    await checkFocusedPeek(fixture);
    await checkPointerPeek(fixture);
    return [
      "slim focus, gh follows j/k, Here toggle, Esc unwind and gg coexistence",
      "sticky preference and staged pointer dwell with immediate fused hover in Peek",
      "dense run/linked facts, single-line paths and exact copy without focus theft",
      "linked children follow Peek; za/zo/zc/l/h fold without activating the parent",
    ];
  } finally {
    fixture.cleanup();
    sidebarPeekMode.set(previous);
  }
}
