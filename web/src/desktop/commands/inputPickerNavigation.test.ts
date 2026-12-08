import { test } from "bun:test";
import assert from "node:assert/strict";
import { clearImeStatus, setImeComposing } from "../vim/imeStatusStore";
import {
  consumeInputPickerKey,
  INPUT_PICKER_CLAIMS,
  inputPickerMotionDelta,
  inputPickerMotionKey,
  moveInputPickerTree,
  type InputPickerMotion,
} from "./inputPickerNavigation";

function key(code: string, overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    code,
    key: "Process",
    keyCode: 229,
    isComposing: false,
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    target: null,
    ...overrides,
  } as KeyboardEvent;
}

const motions: readonly [string, InputPickerMotion][] = [
  ["KeyH", "h"],
  ["KeyJ", "j"],
  ["KeyK", "k"],
  ["KeyL", "l"],
  ["KeyD", "halfDown"],
  ["KeyU", "halfUp"],
];

test("input picker motions use the physical key, including idle CJK Process/229", () => {
  for (const [code, expected] of motions) {
    assert.equal(inputPickerMotionKey(key(code)), expected);
    assert.equal(inputPickerMotionKey(key(code, { key: "translated", keyCode: 0 })), expected);
  }
  assert.equal(inputPickerMotionKey(key("KeyP", { key: "j" })), null);
  assert.equal(inputPickerMotionKey(key("", { key: "j", keyCode: 74 })), null);
  assert.equal(inputPickerMotionKey(key("ArrowDown")), null);
});

test("pickers claim only exact Control chords, never Command or modified variants", () => {
  for (const [code] of motions) {
    for (const modifiers of [
      { ctrlKey: false },
      { ctrlKey: false, metaKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
      assert.equal(inputPickerMotionKey(key(code, modifiers)), null);
    }
  }
  assert.deepEqual(INPUT_PICKER_CLAIMS.split(" "), ["h", "j", "k", "l", "d", "u"]);
});

test("active composition owns every input picker motion, even with a Control modifier", () => {
  for (const [code] of motions) {
    assert.equal(inputPickerMotionKey(key(code, { isComposing: true })), null);
  }
  // The shared editor composition store also wins when a native keydown
  // arrives without isComposing.
  setImeComposing(false);
  try {
    assert.equal(inputPickerMotionKey(key("KeyJ", { isComposing: false })), null);
  } finally {
    clearImeStatus();
  }
  assert.equal(inputPickerMotionKey(key("KeyJ")), "j");
});

test("picker half-page motion and consumption are independent of the host router", () => {
  assert.deepEqual(
    motions.map(([, motion]) => inputPickerMotionDelta(motion, 6)),
    [0, 1, -1, 0, 6, -6],
  );
  const calls: string[] = [];
  consumeInputPickerKey({
    preventDefault: () => calls.push("preventDefault"),
    stopPropagation: () => calls.push("stopPropagation"),
  });
  assert.deepEqual(calls, ["preventDefault", "stopPropagation"]);
});

test("tree picker Control motions use real row activation and keep the search focused", () => {
  const calls: string[] = [];
  const row = (id: string, level: number, expanded?: boolean) =>
    ({
      getAttribute: (name: string) =>
        name === "aria-level"
          ? String(level)
          : name === "aria-expanded" && expanded !== undefined
            ? String(expanded)
            : null,
      focus: () => calls.push(`focus:${id}`),
      scrollIntoView: () => calls.push(`scroll:${id}`),
      click: () => calls.push(`click:${id}`),
      closest: () => null,
    }) as unknown as HTMLElement;
  const folder = row("folder", 1, true);
  const child = row("child", 2);
  const next = row("next", 1);
  const rows = [folder, child, next];
  const search = {
    value: "",
    focus: () => calls.push("focus:search"),
  } as unknown as HTMLInputElement;
  const move = (motion: InputPickerMotion, current: HTMLElement, repeat = false) => {
    calls.length = 0;
    moveInputPickerTree(motion, { rows, current, search, keepSearch: true, repeat });
    return [...calls];
  };
  assert.deepEqual(move("j", child), ["focus:next", "scroll:next", "focus:search"]);
  assert.deepEqual(move("k", child), ["focus:folder", "scroll:folder", "focus:search"]);
  assert.deepEqual(move("l", folder), ["focus:child", "scroll:child", "focus:search"]);
  assert.deepEqual(move("l", child), ["click:child"]);
  assert.deepEqual(move("h", child), ["focus:folder", "scroll:folder", "focus:search"]);
  assert.deepEqual(move("h", folder), ["click:folder"]);
  assert.deepEqual(move("l", child, true), []);
  assert.deepEqual(move("halfDown", folder), ["focus:next", "scroll:next", "focus:search"]);
});
