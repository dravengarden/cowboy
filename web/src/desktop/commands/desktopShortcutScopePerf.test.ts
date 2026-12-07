import { test } from "bun:test";
import { assertEquals } from "../../../../tools/test-assert.ts";
import { codeMirrorOwnsPrintableKey } from "./desktopShortcutScope";

test("printable CM keys skip modified shortcuts but preserve bare and Shift bindings", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "Element");
  class FakeElement {
    matches(selector: string) {
      return selector === ".cm-content[contenteditable='true']";
    }
  }
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
  try {
    const event = { target: new FakeElement(), key: "x", code: "KeyX", metaKey: false,
      ctrlKey: false, altKey: false, shiftKey: false } as unknown as KeyboardEvent;
    const chords = ["Mod+X", "Ctrl+X", "alt + x", "Meta+X"].map((shortcut) => ({
      shortcut, allowInEditor: true,
    }));
    for (const mac of [true, false]) {
      assertEquals(codeMirrorOwnsPrintableKey(event, chords, mac), true);
      assertEquals(codeMirrorOwnsPrintableKey(event, [...chords, { shortcut: "X", allowInEditor: true }], mac), false);
      assertEquals(codeMirrorOwnsPrintableKey(event, [...chords, { shortcut: "Shift+X", allowInEditor: true }], mac), true);
      assertEquals(codeMirrorOwnsPrintableKey({ ...event, key: "X", shiftKey: true }, [{ shortcut: "Shift+X", allowInEditor: true }], mac), false);
      assertEquals(codeMirrorOwnsPrintableKey(event, [{ shortcut: "X", allowInEditor: false }], mac), true);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "Element", original);
    else Reflect.deleteProperty(globalThis, "Element");
  }
});
