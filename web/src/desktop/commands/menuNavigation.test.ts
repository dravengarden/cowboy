import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Glob } from "bun";
import {
  clearMenuNavigationChord,
  clearPopupKeyboardCursor,
  desktopMenuNavigationKey,
  popupListMotion,
} from "./menuNavigation";
import { clearImeStatus, setImeComposing } from "../vim/imeStatusStore";

class FakeMenuElement {
  readonly selectors: Set<string>;
  parentElement: FakeMenuElement | null = null;
  readonly children: FakeMenuElement[] = [];
  readonly dispatched: string[] = [];
  constructor(selectors: string[], parent?: FakeMenuElement) {
    this.selectors = new Set(selectors);
    if (parent) {
      this.parentElement = parent;
      parent.children.push(this);
    }
  }
  get ownerDocument() {
    return globalThis.document;
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.selectors.has(part.trim()));
  }
  closest(selector: string): FakeMenuElement | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  contains(node: FakeMenuElement | null): boolean {
    return !!node && (node === this || this.contains(node.parentElement));
  }
  querySelector(selector: string): FakeMenuElement | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  getAttribute(): string | null {
    return null;
  }
  hasAttribute(): boolean {
    return false;
  }
  setAttribute(): void {}
  removeAttribute(): void {}
  dispatchEvent(event: { key?: string }): boolean {
    if (event.key) this.dispatched.push(event.key);
    return true;
  }
  focus(): void {
    Object.assign(this.ownerDocument, { activeElement: this });
  }
}

function withFakeMenuDom(active: FakeMenuElement, layers: FakeMenuElement[], fn: () => void): void {
  const g = globalThis as Record<string, unknown>;
  const globals = ["Element", "HTMLElement", "KeyboardEvent", "document", "getComputedStyle"];
  const saved = globals.map((name) => Object.getOwnPropertyDescriptor(g, name));
  g.Element = FakeMenuElement;
  g.HTMLElement = FakeMenuElement;
  g.document = { activeElement: active, querySelectorAll: () => layers };
  g.getComputedStyle = () => ({ visibility: "visible", display: "block" });
  g.KeyboardEvent = class FakeKeyboardEvent {
    readonly key: string;
    readonly code: string;
    constructor(_type: string, init: { key: string; code: string }) {
      this.key = init.key;
      this.code = init.code;
    }
    preventDefault() {}
  };
  try {
    fn();
  } finally {
    clearMenuNavigationChord();
    clearPopupKeyboardCursor();
    globals.forEach((name, index) => {
      const descriptor = saved[index];
      if (descriptor) Object.defineProperty(g, name, descriptor);
      else Reflect.deleteProperty(g, name);
    });
  }
}

function makeKey(
  key: string,
  code: string,
  target: FakeMenuElement | null = null,
  patch: Partial<KeyboardEvent> = {},
): KeyboardEvent {
  let prevented = false;
  return {
    key,
    code,
    keyCode: 0,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
    },
    stopImmediatePropagation() {},
    ...patch,
  } as unknown as KeyboardEvent;
}

const muiMenu = (parent?: FakeMenuElement) =>
  new FakeMenuElement([".MuiList-root[role='menu']", "[role='menu']"], parent);

test("popup aliases are physical, case-sensitive, and exact-Control in search", () => {
  for (const [letter, expected] of [
    ["j", "ArrowDown"],
    ["k", "ArrowUp"],
    ["h", "Escape"],
    ["l", "Enter"],
    ["g", "g"],
    ["G", "End"],
  ] as const) {
    const event = makeKey("Process", `Key${letter.toUpperCase()}`, null, {
      keyCode: 229,
      shiftKey: letter === "G",
    });
    assert.equal(popupListMotion(event), expected);
    assert.equal(popupListMotion(event, { search: true }), null, "unmodified letters type");
    assert.equal(
      popupListMotion(makeKey(letter, event.code, null, { shiftKey: letter !== "G" })),
      letter === "G" ? "g" : letter === "g" ? "End" : null,
    );
  }
  for (const [letter, expected] of [
    ["j", "ArrowDown"],
    ["k", "ArrowUp"],
    ["h", "Escape"],
    ["l", "Enter"],
    ["d", "halfDown"],
    ["u", "halfUp"],
  ] as const) {
    const code = `Key${letter.toUpperCase()}`;
    const control = makeKey("Process", code, null, { ctrlKey: true, keyCode: 229 });
    assert.equal(popupListMotion(control, { search: true }), expected);
    assert.equal(popupListMotion(control), expected);
    for (const modifiers of [{ metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      assert.equal(
        popupListMotion(makeKey(letter, code, null, { ctrlKey: true, ...modifiers })),
        null,
      );
    }
    assert.equal(popupListMotion(makeKey(letter, code, null, { metaKey: true })), null);
  }
  assert.equal(popupListMotion(makeKey("l", "KeyL"), { horizontal: true }), "ArrowDown");
  assert.equal(popupListMotion(makeKey("h", "KeyH"), { horizontal: true }), "ArrowUp");
  assert.equal(popupListMotion(makeKey("ArrowLeft", "ArrowLeft"), { horizontal: true }), "ArrowUp");
  assert.equal(
    popupListMotion(makeKey("ArrowRight", "ArrowRight"), { horizontal: true }),
    "ArrowDown",
  );
  assert.equal(popupListMotion(makeKey(" ", "Space")), null);
  assert.equal(popupListMotion(makeKey("b", "KeyB")), null);
});

test("active composition and the shared IME hold own every popup motion", () => {
  for (const code of ["KeyJ", "KeyH", "KeyG", "KeyL", "KeyD", "Enter", "Escape"]) {
    assert.equal(
      popupListMotion(makeKey("Process", code, null, { isComposing: true, ctrlKey: true })),
      null,
    );
  }
  setImeComposing(false);
  try {
    assert.equal(popupListMotion(makeKey("j", "KeyJ")), null);
    assert.equal(popupListMotion(makeKey("j", "KeyJ", null, { ctrlKey: true })), null);
  } finally {
    clearImeStatus();
  }
});

test("desktopMenuNavigationKey stands aside for an explicitly self-managed popup list", () => {
  const popup = new FakeMenuElement([".MuiPopover-root"]);
  const wrapper = new FakeMenuElement(["[data-desktop-keys='own']"], popup);
  const list = muiMenu(wrapper);
  const option = new FakeMenuElement(["[role='option']"], list);
  withFakeMenuDom(option, [popup, list], () => {
    const event = makeKey("j", "KeyJ", option);
    assert.equal(desktopMenuNavigationKey(event), false);
    assert.equal(event.defaultPrevented, false);
    assert.deepEqual(list.dispatched, []);
  });
});

test("ordinary MUI menus inherit Vim keys even inside a self-managed modal", () => {
  const modal = new FakeMenuElement(["[data-desktop-keys='own']", "[data-ui-exclusive-layer]"]);
  const popup = new FakeMenuElement([".MuiPopover-root"], modal);
  const list = muiMenu(popup);
  const item = new FakeMenuElement(["[role='menuitem']"], list);
  withFakeMenuDom(item, [modal, popup, list], () => {
    const event = makeKey("j", "KeyJ", item);
    assert.equal(desktopMenuNavigationKey(event), true);
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(list.dispatched, ["ArrowDown"]);
  });
});

test("focus parked on the Popup's Paper can enter its list, not the covered modal", () => {
  const popup = new FakeMenuElement([".MuiPopover-root"]);
  const paper = new FakeMenuElement([".MuiPopover-paper"], popup);
  const list = muiMenu(paper);
  withFakeMenuDom(paper, [popup, list], () => {
    assert.equal(desktopMenuNavigationKey(makeKey("k", "KeyK", paper)), true);
    assert.equal(document.activeElement, list as unknown as Element);
    assert.deepEqual(list.dispatched, ["ArrowUp"]);
  });
});

test("gg is local to one list, expires, and never starts typeahead", () => {
  const popup = new FakeMenuElement([".MuiPopover-root"]);
  const list = muiMenu(popup);
  const row = new FakeMenuElement(["[role='menuitem']"], list);
  withFakeMenuDom(row, [popup, list], () => {
    const g = (time: number, repeat = false) =>
      desktopMenuNavigationKey(makeKey("g", "KeyG", row, { repeat }), time);
    assert.equal(g(100), true);
    assert.equal(g(200, true), true);
    assert.deepEqual(list.dispatched, []);
    g(300);
    assert.deepEqual(list.dispatched, ["Home"]);
    g(400);
    g(2000);
    assert.deepEqual(list.dispatched, ["Home"]);
    clearMenuNavigationChord();
    g(2100);
    assert.deepEqual(list.dispatched, ["Home"]);
    g(2200);
    assert.deepEqual(list.dispatched, ["Home", "Home"]);
    assert.equal(desktopMenuNavigationKey(makeKey("G", "KeyG", row, { shiftKey: true })), true);
    assert.deepEqual(list.dispatched, ["Home", "Home", "End"]);
  });
});

test("a covered popup never acquires the top layer's keys", () => {
  const popup = new FakeMenuElement([".MuiPopover-root"]);
  const list = muiMenu(popup);
  const item = new FakeMenuElement(["[role='menuitem']"], list);
  const newer = new FakeMenuElement(["[role='dialog']"]);
  withFakeMenuDom(item, [popup, list, newer], () => {
    assert.equal(desktopMenuNavigationKey(makeKey("j", "KeyJ", item)), false);
    assert.deepEqual(list.dispatched, []);
  });
});

test("desktop installs the default popup grammar before the modal and workspace routers", () => {
  const app = readFileSync(new URL("../DesktopApp.tsx", import.meta.url), "utf8");
  const router = readFileSync(new URL("./DesktopCommandProvider.tsx", import.meta.url), "utf8");
  assert.match(app, /<DesktopCommandProvider>/);
  const start = router.indexOf("const onKeyDown = (event: KeyboardEvent): void => {");
  const popup = router.indexOf("if (desktopMenuNavigationKey(event))", start);
  assert(start >= 0 && popup > start);
  for (const marker of [
    "const layers = exclusiveLayers()",
    "isBrowserChord(event",
    "regionMotionKey(event)",
    "dispatchDesktopCommandPostIme({",
  ]) {
    assert(router.indexOf(marker, start) > popup, marker);
  }
});

test("Desktop option popups never bypass the app with a native OS select", () => {
  const src = new URL("../../", import.meta.url).pathname;
  const production = [...new Glob("**/*.tsx").scanSync(src)].filter(
    (file) =>
      !/(?:\.test\.|\.fixture\.|Browser(?:Conformance|Checks|Fixture)|(?:Fixture|Conformance)\.tsx$)/.test(
        file,
      ),
  );
  const native =
    /<(?:select|NativeSelect)\b|<Select\b[^>]*\bnative(?:\s|=|\/|>)|\bselect:\s*\{[^{}]*\bnative:\s*true/;
  const findings = production.filter((file) => native.test(readFileSync(src + file, "utf8")));
  // ForkConfiguration deliberately branches to DesktopForkFields instead of
  // its touch-only native select. Do not admit more native Desktop pickers.
  assert.deepEqual(findings.sort(), ["ForkConfiguration.tsx", "SessionStartSettings.tsx"]);
  const fork = readFileSync(src + "ForkConfiguration.tsx", "utf8");
  assert.match(fork, /if \(desktop\) \{\s*return \(\s*<DesktopForkFields\b/);
  assert.match(fork.slice(fork.indexOf("function TouchForkFields")), native);
  const start = readFileSync(src + "SessionStartSettings.tsx", "utf8");
  assert.match(start, /const StartOption = desktop \? MenuItem : "option"/);
  assert.equal(start.match(/\bnative=\{!desktop\}/g)?.length, 2);
  assert(!native.test(start.replaceAll("native={!desktop}", "")));
});
