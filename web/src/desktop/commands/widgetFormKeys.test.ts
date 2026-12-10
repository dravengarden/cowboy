import { afterEach, beforeEach, test } from "bun:test";
import { assertEquals } from "../../../../tools/test-assert";
import { isMac } from "../../platform";
import { handleOptionListKey, handleWidgetFormKey } from "./widgetFormKeys";

// A small geometry/DOM fixture, like the modal grammar's tests. Actual native
// controls, selection, claims and renderer focus are covered in CDP too.
class Control {
  children: Control[] = [];
  attrs = new Map<string, string>();
  focused = 0;
  clicked = 0;
  scrollTop = 0;
  scrollHeight = 20;
  clientHeight = 20;
  value = "draft";
  selectionStart: number | null = 0;
  selectionEnd = 0;
  constructor(
    readonly selectors: string[],
    readonly parentElement: Control | null = null,
    readonly y = 0,
    readonly x = 0,
  ) {
    parentElement?.children.push(this);
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => {
      const value = part.trim();
      if (value === "[data-desktop-field-cursor]")
        return this.attrs.has("data-desktop-field-cursor");
      if (value.startsWith("textarea")) return this.selectors.includes("textarea");
      return this.selectors.includes(value);
    });
  }
  closest(selector: string): Control | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  contains(other: Control): boolean {
    return this === other || (!!other.parentElement && this.contains(other.parentElement));
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  querySelectorAll(selector: string): Control[] {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getClientRects() {
    return [{}];
  }
  getBoundingClientRect() {
    return { top: this.y, bottom: this.y + 20, left: this.x, right: this.x + 40 };
  }
  focus() {
    this.focused++;
  }
  scrollIntoView() {}
  click() {
    this.clicked++;
  }
  setSelectionRange(start: number, end: number) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}
class Input extends Control {}
class Textarea extends Control {}
const properties = new Map<string, PropertyDescriptor | undefined>();
beforeEach(() => {
  for (const [name, value] of Object.entries({
    Element: Control,
    HTMLElement: Control,
    HTMLInputElement: Input,
    HTMLTextAreaElement: Textarea,
    getComputedStyle: () => ({ visibility: "visible", display: "block" }),
  })) {
    properties.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
afterEach(() => {
  for (const [name, descriptor] of properties)
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  properties.clear();
});

function asElement(control: Control) {
  return control as unknown as HTMLElement;
}
function stroke(target: Control, code: string, options: Partial<KeyboardEvent> = {}) {
  let prevented = false,
    stopped = false;
  return {
    event: {
      target,
      code,
      key: "Process",
      keyCode: 229,
      isComposing: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      ...options,
    } as unknown as KeyboardEvent,
    consumed: () => prevented && stopped,
  };
}

function fixture() {
  const root = new Control(["[data-desktop-keys='own']"]);
  const list = new Control(["[data-widget-options]"], root);
  const option = (id: string, y: number) => {
    const node = new Input(
      [
        "input:not([type='hidden'])",
        "input[data-widget-option-input]",
        "input",
        "input[type='radio']",
      ],
      list,
      y,
    );
    node.attrs.set("data-widget-option-input", id);
    return node;
  };
  const first = option("one", 0);
  const second = option("two", 32);
  const host = new Control([".MuiInputBase-root", "[data-desktop-vim='off']", "[data-ui-widget-field]"], root, 64);
  const field = new Textarea(["textarea"], host, 64);
  const submit = new Control(["button"], root, 96);
  const decline = new Control(["button"], root, 96, 80);
  return { root, list, first, second, host, field, submit, decline };
}

test("row motions traverse a clipped form body before its pinned answer bar", () => {
  const root = new Control(["[data-desktop-keys='own']"]);
  const body = new Control(["[data-widget-scroll-body]"], root, 0);
  body.scrollTop = 40;
  body.clientHeight = 120;
  body.scrollHeight = 220;
  const host = new Control([".MuiInputBase-root", "[data-desktop-vim='off']", "[data-ui-widget-field]"], body, 96);
  const field = new Textarea(["textarea"], host, 96);
  const next = new Input(
    ["input:not([type='hidden'])", "input[data-widget-option-input]"],
    body,
    136,
  );
  const last = new Input(
    ["input:not([type='hidden'])", "input[data-widget-option-input]"],
    body,
    168,
  );
  const decline = new Control(["button"], root, 126);
  // On screen the footer intersects the next option, but its logical row
  // follows the entire form. Native focus will reveal each option in turn.
  assertEquals(handleWidgetFormKey(stroke(host, "KeyJ").event, asElement(root), {}), true);
  assertEquals(next.focused, 1);
  assertEquals(decline.focused, 0);
  assertEquals(handleWidgetFormKey(stroke(next, "KeyJ").event, asElement(root), {}), true);
  assertEquals(last.focused, 1);
  assertEquals(handleWidgetFormKey(stroke(last, "KeyJ").event, asElement(root), {}), true);
  assertEquals(decline.focused, 1);
  assertEquals(handleWidgetFormKey(stroke(decline, "KeyK").event, asElement(root), {}), true);
  assertEquals(last.focused, 2);
  assertEquals(handleWidgetFormKey(stroke(next, "KeyK").event, asElement(root), {}), true);
  assertEquals(host.focused, 1);
  assertEquals(field.focused, 0);
});

test("digits act only inside their list, use physical codes and focus the picked input", () => {
  const { list, first, second, submit } = fixture();
  const picks: number[] = [];
  const handler = { onPick: (index: number) => picks.push(index) };
  const digit = stroke(first, "Digit2");
  assertEquals(handleOptionListKey(digit.event, asElement(list), handler), true);
  assertEquals(digit.consumed(), true);
  assertEquals(picks, [1]);
  assertEquals(second.focused, 1);
  const enter = stroke(second, "Enter");
  assertEquals(handleOptionListKey(enter.event, asElement(list), handler), true);
  assertEquals(picks, [1, 1]);
  for (const event of [
    stroke(submit, "Digit1"),
    stroke(first, "Digit9"),
    stroke(first, "Digit1", { isComposing: true }),
    stroke(first, "Digit1", { shiftKey: true }),
  ]) {
    assertEquals(handleOptionListKey(event.event, asElement(list), handler), false);
    assertEquals(event.consumed(), false);
  }
});

test("form motions follow geometry, gg/G and Tab wrap within the root", () => {
  const { root, first, second, host, submit, decline } = fixture();
  const act = (target: Control, key: string, extra?: Partial<KeyboardEvent>) =>
    handleWidgetFormKey(stroke(target, key, extra).event, asElement(root), {});
  assertEquals(act(first, "KeyJ"), true);
  assertEquals(second.focused, 1);
  assertEquals(act(second, "KeyJ"), true);
  assertEquals(host.focused, 1);
  assertEquals(act(submit, "KeyL"), true);
  assertEquals(decline.focused, 1);
  assertEquals(act(decline, "Tab"), true);
  assertEquals(first.focused, 1);
  assertEquals(act(first, "Tab", { shiftKey: true }), true);
  assertEquals(decline.focused, 2);
  act(decline, "KeyG");
  act(decline, "KeyG");
  assertEquals(first.focused, 2);
  act(first, "KeyG", { shiftKey: true });
  assertEquals(decline.focused, 3);
});

test("field Escape goes to Normal before leaving; Mod+Enter is opt-in and IME owns every key", () => {
  const { root, field, host, submit } = fixture();
  let left = 0,
    sent = 0;
  const opts = {
    onLeave: () => left++,
    onSubmit: () => {
      sent++;
      return true;
    },
  };
  const act = (target: Control, key: string, extra?: Partial<KeyboardEvent>, options = opts) =>
    handleWidgetFormKey(
      stroke(target, key, { key: "Escape", keyCode: 27, ...extra }).event,
      asElement(root),
      options,
    );
  assertEquals(act(field, "Escape"), true);
  assertEquals(left, 0);
  assertEquals(host.focused, 1);
  assertEquals(act(host, "KeyA"), true);
  assertEquals(field.focused, 1);
  assertEquals(field.selectionStart, 5);
  assertEquals(act(field, "BracketLeft", { ctrlKey: true }), true);
  if (!isMac) assertEquals(act(host, "BracketLeft", { ctrlKey: true }), false);
  assertEquals(act(host, "Escape"), true);
  assertEquals(left, 1);
  const modifiers = isMac ? { metaKey: true } : { ctrlKey: true };
  assertEquals(act(field, "Enter", modifiers), true);
  assertEquals(act(submit, "Enter", { ...modifiers, repeat: true }), true);
  assertEquals(sent, 1);
  assertEquals(act(submit, "Enter", { ...modifiers, isComposing: true }), false);
  assertEquals(act(field, "Escape", { isComposing: true }), false);
  assertEquals(
    handleWidgetFormKey(stroke(submit, "Enter", modifiers).event, asElement(root), {}),
    true,
  );
  assertEquals(sent, 1);
});

test("an Escape pre-cancelled by the native fullscreen guard still unwinds the form", () => {
  const { root, field, host, first } = fixture();
  let left = 0;
  // DesktopApp's capture guard calls preventDefault on every plain Escape
  // before React sees it; any other key that arrives cancelled has an owner.
  const cancelled = (target: Control, code: string, key = "Escape") => {
    const stroked = stroke(target, code, { key, keyCode: key === "Escape" ? 27 : 0 });
    stroked.event.preventDefault();
    return handleWidgetFormKey(stroked.event, asElement(root), { onLeave: () => left++ });
  };
  assertEquals(cancelled(field, "Escape"), true);
  assertEquals(host.focused, 1);
  assertEquals(cancelled(host, "Escape"), true);
  assertEquals(left, 1);
  assertEquals(cancelled(first, "KeyJ", "j"), false);
  assertEquals(cancelled(first, "Tab", "Tab"), false);
});
