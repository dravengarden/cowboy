import { readDesktopCommandProviderSource } from "../../appSource.test.ts";
import { readDesktopTopBarSource } from "../../appSource.test.ts";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, spyOn, test } from "bun:test";
import { assert, assertEquals } from "../../../../tools/test-assert.ts";
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut.ts";
import { readAppSource, readExploreSource, readTranscriptSource } from "../../appSource.test.ts";
import { IME_COMPOSITION_END_HOLD_MS } from "../../imeKey";
import { handleRunConfigKeyDown } from "../runConfigNavigation";
import { clearImeStatus, setImeComposing } from "../vim/imeStatusStore";
import { INPUT_PICKER_CLAIMS } from "./inputPickerNavigation";
import { clearNativeCompositionHold, installNativeCompositionTracker } from "./keyIntent";
import { handleDesktopModalKey } from "./modalNavigation";

const appSource = await readAppSource();
const paletteSource = await readFile(
  new URL("./DesktopCommandPalette.tsx", import.meta.url),
  "utf8",
);
const providerSource = await readDesktopCommandProviderSource();
// The Run configuration keymap moved beside its dialog.
const topBarSource = (
  await Promise.all([
    readDesktopTopBarSource(),
    readFile(new URL("../runConfigNavigation.ts", import.meta.url), "utf8"),
  ])
).join("\n");
const transcriptSource = [
  await readTranscriptSource(),
  await readFile(new URL("../../toolDetailsKeyboard.ts", import.meta.url), "utf8"),
].join("\n");
const exploreSource = await readExploreSource();
const modalGuardSource = await readFile(new URL("./modalGuard.ts", import.meta.url), "utf8");

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attrs = new Map<string, string>();
  focusCalls = 0;
  constructor(
    private readonly selectors: readonly string[],
    readonly parentElement: FakeElement | null = null,
    private readonly top = 0,
  ) {
    parentElement?.children.push(this);
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.selectors.includes(part.trim()));
  }
  closest(selector: string): FakeElement | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  contains(other: FakeElement): boolean {
    return this === other || (!!other.parentElement && this.contains(other.parentElement));
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }
  getClientRects(): object[] {
    return [{}];
  }
  getBoundingClientRect() {
    return { top: this.top, bottom: this.top + 20, left: 0, right: 100 };
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  focus(): void {
    this.focusCalls++;
  }
  scrollIntoView(): void {}
}

class FakeInput extends FakeElement {}
class FakeTextArea extends FakeElement {}

// Scope DOM doubles so tests of unrelated surfaces keep their own globals.
let originalElement: PropertyDescriptor | undefined;
beforeEach(() => {
  originalElement = Object.getOwnPropertyDescriptor(globalThis, "Element");
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
});
afterEach(() => {
  if (originalElement) Object.defineProperty(globalThis, "Element", originalElement);
  else Reflect.deleteProperty(globalThis, "Element");
  clearNativeCompositionHold();
  clearImeStatus();
});

const BUTTON = new FakeElement(["button"]) as unknown as EventTarget;
const INPUT = new FakeElement(["input"]) as unknown as EventTarget;
const VIM_SINK = new FakeElement(["[data-vim-command-sink]"]) as unknown as EventTarget;

function key(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    isComposing: false,
    key: "f",
    code: "KeyF",
    keyCode: 70,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: BUTTON,
    ...overrides,
  } as KeyboardEvent;
}

const IDLE_CJK = { key: "Process", keyCode: 229 } as const;

test("an idle CJK source cannot disable a shortcut on dialog chrome", () => {
  // The Session dialog's `F` (Replace or fork) under macOS Pinyin.
  assertEquals(desktopImeOwnsKey(key(IDLE_CJK)), false);
  assertEquals(shortcutKey(key(IDLE_CJK)), "f");
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "KeyJ" })), "j");
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "KeyG", shiftKey: true })), "G");
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "Comma" })), ",");
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "Slash" })), "/");
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "Semicolon" })), ";");
  for (const code of ["Enter", "ArrowDown", "Escape", "Home"]) {
    assertEquals(shortcutKey(key({ ...IDLE_CJK, code })), code);
  }
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "Space" })), " ");
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "Digit2" })), "2");
  assertEquals(shortcutKey(key({ ...IDLE_CJK, code: "Digit1", key: "１" })), "1");
  assertEquals(shortcutKey(key({ key: "Dead", code: "KeyJ" })), "j");
});

test("the Vim Normal sink resolves IME-labelled j/k physically even with a stale isComposing bit", () => {
  for (const [code, physical] of [
    ["KeyJ", "j"],
    ["KeyK", "k"],
    ["Escape", "Escape"],
  ]) {
    for (const isComposing of [false, true]) {
      const event = key({ ...IDLE_CJK, target: VIM_SINK, code, isComposing });
      assertEquals(desktopImeOwnsKey(event), false);
      assertEquals(shortcutKey(event), physical);
    }
  }
});

test("text fields and real compositions keep IME keys", () => {
  for (const event of [
    key({ ...IDLE_CJK, target: INPUT }),
    key({ key: "Dead", target: INPUT }),
    key({ isComposing: true }),
    key({ isComposing: true, target: INPUT }),
  ]) {
    assertEquals(desktopImeOwnsKey(event), true);
    assertEquals(shortcutKey(event), null);
  }
  // Plain typing in a field is text, not an IME key.
  assertEquals(desktopImeOwnsKey(key({ target: INPUT })), false);
});

test("idle CJK physical Control motions and Mod chords work from editable fields", () => {
  for (const [code, expected, modifiers] of [
    ["KeyH", "h", { ctrlKey: true }],
    ["KeyJ", "j", { ctrlKey: true }],
    ["KeyK", "k", { ctrlKey: true }],
    ["KeyL", "l", { ctrlKey: true }],
    ["Enter", "Enter", { metaKey: true }],
    ["NumpadEnter", "Enter", { ctrlKey: true }],
    ["Period", ".", { metaKey: true }],
    ["KeyK", "k", { metaKey: true }],
    ["KeyK", "k", { altKey: true }],
  ] as const) {
    const event = key({ ...IDLE_CJK, code, ...modifiers, target: INPUT });
    assertEquals(desktopImeOwnsKey(event), false);
    assertEquals(shortcutKey(event), expected);
    assertEquals(desktopImeOwnsKey({ ...event, isComposing: true }), true);
    assertEquals(shortcutKey({ ...event, isComposing: true }), null);
  }
});

test("native and editor composition suppress both bare shortcuts and chords through the commit hold", () => {
  const events = [
    key({ ...IDLE_CJK, code: "Space" }),
    key({ ...IDLE_CJK, code: "KeyJ", target: VIM_SINK }),
    key({ ...IDLE_CJK, code: "KeyK", target: VIM_SINK, isComposing: true }),
    key({ ...IDLE_CJK, code: "KeyJ", ctrlKey: true, target: INPUT }),
    key({ ...IDLE_CJK, code: "Enter", metaKey: true, target: INPUT }),
    key({ code: "Escape", key: "Escape" }),
  ];
  const verifyIme = () => {
    for (const event of events) {
      assertEquals(desktopImeOwnsKey(event), true);
      assertEquals(shortcutKey(event), null);
    }
  };
  setImeComposing(false);
  verifyIme();
  clearImeStatus();
  const root = new EventTarget();
  installNativeCompositionTracker(root as unknown as Document);
  const clock = spyOn(Date, "now").mockReturnValue(20_000);
  try {
    root.dispatchEvent(new Event("compositionstart"));
    verifyIme();
    root.dispatchEvent(new Event("compositionend"));
    clock.mockReturnValue(20_000 + IME_COMPOSITION_END_HOLD_MS - 1);
    verifyIme();
    clock.mockReturnValue(20_000 + IME_COMPOSITION_END_HOLD_MS);
    for (const event of events) assertEquals(desktopImeOwnsKey(event), false);
    assertEquals(events.map(shortcutKey), [" ", "j", "k", "j", "Enter", "Escape"]);
  } finally {
    clock.mockRestore();
  }
});

function runConfigFixture() {
  const dialog = new FakeElement(["[role='dialog'][aria-modal='true']", "[role='dialog']"]);
  const panel = new FakeElement(["[data-run-config-panel]"], dialog);
  const context = new FakeElement(["[data-config-pane]"], panel);
  const tools = new FakeElement(["[data-config-pane]"], panel);
  const picker = new FakeElement(["[data-desktop-keys='own']", "[data-desktop-claims]"], context);
  picker.attrs.set("data-desktop-claims", INPUT_PICKER_CLAIMS);
  const searchCursor = new FakeElement([], picker, 10);
  searchCursor.attrs.set("data-desktop-field-cursor", "");
  const search = new FakeInput(["input", "input:not([type='hidden'])"], searchCursor, 10);
  const tree = new FakeElement(["[role='tree']"], picker);
  const row = new FakeElement(["[role='treeitem']"], tree, 40);
  const control = new FakeElement(["button"], context, 70);
  return { dialog, panel, tools, search, searchCursor, row, control };
}

function withRunConfigDom(dialog: FakeElement, active: FakeElement, run: () => void): void {
  const values = {
    HTMLElement: FakeElement,
    HTMLInputElement: FakeInput,
    HTMLTextAreaElement: FakeTextArea,
    document: {
      activeElement: active,
      querySelectorAll: (selector: string) => (dialog.matches(selector) ? [dialog] : []),
      body: null,
    },
    getComputedStyle: () => ({ visibility: "visible", display: "block" }),
  };
  const saved = Object.entries(values).map(([name, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    return { name, descriptor };
  });
  try {
    run();
  } finally {
    for (const { name, descriptor } of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

function captureKey(code: string, target: FakeElement, overrides: Partial<KeyboardEvent> = {}) {
  const calls: string[] = [];
  const event = key({
    ...IDLE_CJK,
    code,
    target: target as unknown as EventTarget,
    preventDefault: () => calls.push("preventDefault"),
    stopPropagation: () => calls.push("stopPropagation"),
    ...overrides,
  });
  return { event, calls };
}

test("Run Configuration capture leaves claimed Control motions to the inline context picker", () => {
  const { dialog, panel, tools, search, row } = runConfigFixture();
  for (const target of [search, row]) {
    withRunConfigDom(dialog, target, () => {
      for (const code of ["KeyH", "KeyJ", "KeyK", "KeyL", "KeyD", "KeyU"]) {
        const { event, calls } = captureKey(code, target, { ctrlKey: true });
        handleRunConfigKeyDown(event, panel as unknown as HTMLElement);
        assertEquals(calls, []);
      }
      assertEquals(tools.focusCalls, 0);
    });
  }
});

test("unclaimed Run Configuration motions and the tree's Normal brackets still leave the pane", () => {
  const { dialog, panel, tools, row, control } = runConfigFixture();
  withRunConfigDom(dialog, control, () => {
    const { event, calls } = captureKey("KeyL", control, { ctrlKey: true });
    handleRunConfigKeyDown(event, panel as unknown as HTMLElement);
    assertEquals(calls, ["preventDefault", "stopPropagation"]);
    assertEquals(tools.focusCalls, 1);
  });
  withRunConfigDom(dialog, row, () => {
    const { event, calls } = captureKey("BracketRight", row);
    handleRunConfigKeyDown(event, panel as unknown as HTMLElement);
    assertEquals(calls, ["preventDefault", "stopPropagation"]);
    assertEquals(tools.focusCalls, 2);
  });
});

test("Run Configuration bare J still reaches the tree from the search field's Normal cursor", () => {
  const { dialog, panel, searchCursor, row } = runConfigFixture();
  withRunConfigDom(dialog, searchCursor, () => {
    const { event, calls } = captureKey("KeyJ", searchCursor);
    handleRunConfigKeyDown(event, panel as unknown as HTMLElement);
    assertEquals(calls, ["preventDefault", "stopPropagation"]);
    assertEquals(row.focusCalls, 1);
  });
});

test("Run Configuration and the shared modal grammar do not consume composition keys", () => {
  const { dialog, panel, control } = runConfigFixture();
  withRunConfigDom(dialog, control, () => {
    for (const code of ["KeyL", "Escape", "Space", "Enter", "BracketRight"]) {
      const { event, calls } = captureKey(code, control, { isComposing: true, ctrlKey: true });
      handleRunConfigKeyDown(event, panel as unknown as HTMLElement);
      assertEquals(handleDesktopModalKey(event, dialog as unknown as HTMLElement), false);
      assertEquals(calls, []);
    }
  });
});

test("the command hub never bypasses IME ownership for an armed leader", () => {
  const start = providerSource.indexOf("const onKeyDown = (event: KeyboardEvent): void => {");
  const ime = providerSource.indexOf("if (desktopImeOwnsKey(event)) {", start);
  const dispatch = providerSource.indexOf("dispatchDesktopCommandPostIme({", start);
  assert(start >= 0 && ime > start && dispatch > ime);
  assert(!providerSource.slice(start, dispatch).includes("workspaceSequenceOwnsKey"));
});

test("every Desktop shortcut owner checks the shared IME boundary", () => {
  for (const [name, source, minimum] of [
    ["session surfaces", appSource, 3],
    ["command palette", paletteSource, 1],
    ["workspace provider", providerSource, 1],
    ["top bar overlays", topBarSource, 2],
    ["transcript inspector", transcriptSource, 1],
    ["question page navigation", exploreSource, 2],
    ["shared modal guard", modalGuardSource, 1],
  ] as const) {
    const checks =
      source.match(/(?:desktopImeOwnsKey|desktopKeyIntent|shortcutKey|modalHandlerShouldSkip)\(/gu)
        ?.length ?? 0;
    assert(
      checks >= minimum,
      name + " has " + String(checks) + " IME checks; expected " + String(minimum),
    );
  }
});
