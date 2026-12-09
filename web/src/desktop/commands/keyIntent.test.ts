import { afterEach, beforeEach, spyOn, test } from "bun:test";
import assert from "node:assert/strict";
import { IME_COMPOSITION_END_HOLD_MS } from "../../imeKey";
import { clearImeStatus, setImeComposing } from "../vim/imeStatusStore";
import {
  clearNativeCompositionHold,
  desktopKeyIntent,
  type DesktopKeyIntentEvent,
  installNativeCompositionTracker,
  physicalCommandKey,
} from "./keyIntent";

class FakeElement {
  constructor(
    private readonly selectors: readonly string[],
    public readonly readOnly = false,
    public readonly isContentEditable = false,
  ) {}
  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.selectors.includes(part.trim()));
  }
  hasAttribute(name: string): boolean {
    return name === "readonly" && this.readOnly;
  }
}

// Bun has no DOM. Keep the Element double local to these tests.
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

function target(...selectors: string[]): EventTarget {
  return new FakeElement(selectors) as unknown as EventTarget;
}

const INPUT = (): EventTarget => target("input");
const BUTTON = (): EventTarget => target("button");
const VIM_SINK = (): EventTarget => target("[data-vim-command-sink]");
const IDLE_CJK = { key: "Process", keyCode: 229 } as const;

function key(code: string, overrides: Partial<DesktopKeyIntentEvent> = {}): DesktopKeyIntentEvent {
  return {
    code,
    key: code.replace(/^Key/, "").toLowerCase(),
    keyCode: 0,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: BUTTON(),
    ...overrides,
  };
}

const idle = { composing: false };

test("composition owns every key, including modified chords and Esc", () => {
  for (const event of [
    key("Space"),
    key("KeyJ"),
    key("Escape", { key: "Escape", target: INPUT() }),
    key("KeyL", { ...IDLE_CJK, ctrlKey: true }),
    key("Enter", { metaKey: true, target: INPUT() }),
    key("Period", { ctrlKey: true, target: INPUT() }),
    key("KeyK", { altKey: true, target: INPUT() }),
  ]) {
    assert.deepEqual(desktopKeyIntent({ ...event, isComposing: true }, idle), { owner: "ime" });
    assert.deepEqual(desktopKeyIntent(event, { composing: true }), { owner: "ime" });
  }
});

test("a tracked native composition owns even keydowns without isComposing through the hold window", () => {
  const root = new EventTarget();
  installNativeCompositionTracker(root as unknown as Document);
  const clock = spyOn(Date, "now").mockReturnValue(10_000);
  const events = [
    key("Space", IDLE_CJK),
    key("KeyJ", { ...IDLE_CJK, ctrlKey: true, target: INPUT() }),
    key("Enter", { key: "Enter", metaKey: true, target: INPUT() }),
    key("Period", { ...IDLE_CJK, metaKey: true }),
    key("Escape", { key: "Escape" }),
  ];
  try {
    root.dispatchEvent(new Event("compositionstart"));
    for (const event of events) assert.deepEqual(desktopKeyIntent(event), { owner: "ime" });
    root.dispatchEvent(new Event("compositionend"));
    clock.mockReturnValue(10_000 + IME_COMPOSITION_END_HOLD_MS - 1);
    for (const event of events) assert.deepEqual(desktopKeyIntent(event), { owner: "ime" });
    clock.mockReturnValue(10_000 + IME_COMPOSITION_END_HOLD_MS);
    for (const event of events) assert.equal(desktopKeyIntent(event).owner, "command");
  } finally {
    clock.mockRestore();
  }
});

test("the shared CodeMirror composition store also owns every key", () => {
  setImeComposing(false);
  assert.deepEqual(desktopKeyIntent(key("KeyK", { metaKey: true })), { owner: "ime" });
  assert.deepEqual(desktopKeyIntent(key("Space", { target: VIM_SINK() })), { owner: "ime" });
});

test("editable text keeps bare typing, marked text, dead keys and structural keys", () => {
  for (const field of [
    INPUT(),
    target("textarea"),
    target("[contenteditable='true']"),
    target("[contenteditable='plaintext-only']"),
    new FakeElement(["span"], false, true) as unknown as EventTarget,
  ]) {
    assert.deepEqual(desktopKeyIntent(key("KeyJ", { target: field }), idle), {
      owner: "text",
      key: "j",
    });
    for (const marker of [IDLE_CJK, { key: "Dead" }, { key: "字", keyCode: 229 }]) {
      assert.deepEqual(desktopKeyIntent(key("KeyJ", { ...marker, target: field }), idle), {
        owner: "ime",
      });
    }
    assert.deepEqual(desktopKeyIntent(key("Escape", { key: "Escape", target: field }), idle), {
      owner: "text",
      key: "Escape",
    });
  }
});

test("idle CJK sources keep modified chords as physical commands even in editable text", () => {
  const chords = [
    ...["H", "J", "K", "L"].map((letter) => ({
      code: `Key${letter}`,
      expected: letter.toLowerCase(),
      modifiers: { ctrlKey: true },
    })),
    { code: "BracketLeft", expected: "[", modifiers: { ctrlKey: true } },
    { code: "KeyK", expected: "k", modifiers: { metaKey: true } },
    { code: "KeyK", expected: "k", modifiers: { altKey: true } },
    { code: "Enter", expected: "Enter", modifiers: { metaKey: true } },
    { code: "NumpadEnter", expected: "Enter", modifiers: { ctrlKey: true } },
    { code: "Period", expected: ".", modifiers: { ctrlKey: true } },
    { code: "Period", expected: ">", modifiers: { metaKey: true, shiftKey: true } },
  ];
  for (const { code, expected, modifiers } of chords) {
    for (const label of [IDLE_CJK, { key: "Dead", keyCode: 0 }, { key: "字", keyCode: 0 }]) {
      const event = key(code, { ...label, ...modifiers, target: INPUT() });
      assert.deepEqual(
        desktopKeyIntent(event, idle),
        { owner: "command", key: expected, modified: true },
        code,
      );
      assert.deepEqual(desktopKeyIntent({ ...event, isComposing: true }, idle), { owner: "ime" });
    }
  }
});

test("non-editable chrome, every Normal sink and locked fields resolve physical keys", () => {
  for (const chrome of [
    BUTTON(),
    target("div"),
    target("[role='listbox']"),
    target("[role='treeitem']"),
    target("input", "input[type='checkbox']"),
    target("input", "input[type='radio']"),
    target("select"),
    VIM_SINK(),
    target("input", "[data-vim-input-mode='normal']"),
    new FakeElement(["input"], true) as unknown as EventTarget,
    target(".cm-content", "[contenteditable='false']"),
  ]) {
    assert.deepEqual(desktopKeyIntent(key("KeyL", { ...IDLE_CJK, target: chrome }), idle), {
      owner: "command",
      key: "l",
      modified: false,
    });
    assert.deepEqual(desktopKeyIntent(key("Escape", { ...IDLE_CJK, target: chrome }), idle), {
      owner: "command",
      key: "Escape",
      modified: false,
    });
  }
});

test("chrome resolves IME-labelled letters, punctuation, structural keys and digits physically", () => {
  for (const [code, physical, shiftKey] of [
    ["KeyJ", "j", false],
    ["KeyG", "G", true],
    ["Slash", "/", false],
    ["Semicolon", ";", false],
    ["Comma", ",", false],
    ["Period", ".", false],
    ["BracketLeft", "[", false],
    ["Digit1", "1", false],
    ["Digit2", "@", true],
    ["Numpad9", "9", false],
    ["Enter", "Enter", false],
    ["NumpadEnter", "Enter", false],
    ["Space", " ", false],
    ["ArrowDown", "ArrowDown", false],
  ] as const) {
    for (const label of [IDLE_CJK, { key: "Dead", keyCode: 0 }, { key: "２", keyCode: 0 }]) {
      assert.deepEqual(
        desktopKeyIntent(key(code, { ...label, shiftKey }), idle),
        { owner: "command", key: physical, modified: false },
        code,
      );
    }
  }
});

test("physical keys cover the number row without breaking shifted symbols", () => {
  assert.equal(physicalCommandKey({ code: "Digit3", key: "3", shiftKey: false }), "3");
  assert.equal(physicalCommandKey({ code: "Numpad1", key: "1", shiftKey: false }), "1");
  assert.equal(physicalCommandKey({ code: "Digit1", key: "!", shiftKey: true }), "!");
  assert.equal(physicalCommandKey({ code: "Digit1", key: "Process", shiftKey: true }), "!");
  assert.equal(physicalCommandKey({ code: "KeyG", key: "Process", shiftKey: true }), "G");
});

test("only the non-editable Vim command sink discounts an idle isComposing marker", () => {
  for (const code of ["KeyJ", "KeyK", "Escape"]) {
    const marker = { ...IDLE_CJK, isComposing: true };
    assert.deepEqual(desktopKeyIntent(key(code, { ...marker, target: VIM_SINK() }), idle), {
      owner: "command",
      key: physicalCommandKey(key(code)),
      modified: false,
    });
    for (const field of [INPUT(), BUTTON(), target(".cm-content", "[contenteditable='true']")])
      assert.deepEqual(desktopKeyIntent(key(code, { ...marker, target: field }), idle), {
        owner: "ime",
      });
    // A true native/CM6 composition or its commit hold wins even at the sink.
    assert.deepEqual(
      desktopKeyIntent(key(code, { ...marker, target: VIM_SINK() }), { composing: true }),
      { owner: "ime" },
    );
  }
});
