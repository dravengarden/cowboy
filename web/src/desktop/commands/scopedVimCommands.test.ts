import { test } from "bun:test";
import assert from "node:assert/strict";
import { createScopedVimDispatcher } from "./scopedVimCommands";
import { shortcutRegistrationConflict } from "./shortcutRegistrationPolicy";
import { parseShortcut, matchesShortcut } from "./shortcut";
import { desktopCommandShortcut } from "./workspaceShortcuts";
import type { DesktopCommand } from "./desktopCommandHelpers";

class Region {
  constructor(
    readonly dataset = { desktopRegion: "cockpit.doc", desktopFocused: "true" },
    readonly field = false,
  ) {}
  closest(selector: string) {
    if (selector === "[data-desktop-region]") return this;
    return this.field && selector.includes("input") ? this : null;
  }
  matches() {
    return false;
  }
  hasAttribute() {
    return false;
  }
}
function withDom(run: () => void) {
  const old = Object.getOwnPropertyDescriptor(globalThis, "Element");
  Object.defineProperty(globalThis, "Element", { configurable: true, value: Region });
  try {
    run();
  } finally {
    if (old) Object.defineProperty(globalThis, "Element", old);
    else Reflect.deleteProperty(globalThis, "Element");
  }
}
function stroke(key: string, target: Region, patch: Partial<KeyboardEvent> = {}) {
  return {
    key,
    code: key === "[" ? "BracketLeft" : key === "]" ? "BracketRight" : `Key${key.toUpperCase()}`,
    keyCode: 0,
    isComposing: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: /[A-Z]/.test(key),
    defaultPrevented: false,
    repeat: false,
    target,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopImmediatePropagation() {},
    ...patch,
  } as unknown as KeyboardEvent;
}
function command(keys: string, run: () => void = () => {}): DesktopCommand {
  return {
    id: keys,
    title: keys,
    group: "Review",
    regions: ["cockpit.doc"],
    vimSequence: [...keys],
    run,
  };
}
test("case-sensitive Vim registrations coexist without changing product-letter semantics", () => {
  for (const [a, b] of [
    ["t", "T"],
    ["r", "R"],
    ["gG", "gg"],
    ["[[", "[f"],
  ]) {
    assert.equal(shortcutRegistrationConflict(command(a!), [command(b!)]), null);
  }
  assert.match(shortcutRegistrationConflict(command("g"), [command("gg")])!, /overlaps/);
  assert.match(
    shortcutRegistrationConflict({ ...command("t"), regions: ["prompt.composer"] }, [])!,
    /cockpit review/,
  );
  assert.equal(desktopCommandShortcut(command("t")), "t");
  assert.equal(desktopCommandShortcut(command("T")), "Shift+T");
  assert.equal(desktopCommandShortcut(command("gg")), "g → g");
  assert.equal(matchesShortcut(parseShortcut("T"), stroke("t", new Region()), false), true);
  assert.equal(matchesShortcut(parseShortcut("T"), stroke("T", new Region()), false), true);
});
test("dispatches physical case and repeated sequences only in their owning region", () =>
  withDom(() => {
    const calls: string[] = [];
    const cmds = ["t", "T", "r", "R", "[[", "]]", "[f", "gg"].map((keys) =>
      command(keys, () => calls.push(keys)),
    );
    const router = createScopedVimDispatcher();
    const region = new Region(),
      other = new Region();
    function send(key: string, now: number, target = region, patch: Partial<KeyboardEvent> = {}) {
      return router.feed(stroke(key, target, patch), cmds, "conversation", "cockpit.doc", now);
    }
    assert.equal(send("t", 0, region, { key: "Process", keyCode: 229 }), true);
    send("T", 1);
    send("r", 2);
    send("R", 3);
    send("[", 4);
    send("[", 5);
    send("[", 6);
    send("f", 7);
    send("g", 8);
    send("g", 9, region, { repeat: true });
    assert.deepEqual(calls, ["t", "T", "r", "R", "[[", "[f"]);
    send("g", 10);
    assert.equal(calls.at(-1), "gg");
    send("]", 11);
    send("]", 12, other);
    assert.equal(calls.at(-1), "gg");
    router.clear();
    send("[", 20);
    send("[", 1500);
    assert.equal(calls.at(-1), "gg");
  }));
test("IME, modified keys, native fields and stale regions cannot run or continue a Vim command", () =>
  withDom(() => {
    let runs = 0;
    const cmds = [command("t", () => runs++), command("[[", () => runs++)];
    const router = createScopedVimDispatcher();
    const region = new Region();
    const feed = (
      key: string,
      patch: Partial<KeyboardEvent> = {},
      target = region,
      focused = "cockpit.doc",
    ) => router.feed(stroke(key, target, patch), cmds, "conversation", focused, 1);
    assert.equal(feed("t", { isComposing: true }), false);
    assert.equal(feed("t", { ctrlKey: true }), false);
    assert.equal(feed("t", {}, new Region(undefined, true)), false);
    assert.equal(feed("t", {}, region, "prompt.composer"), false);
    assert.equal(feed("[", { shiftKey: true }), false);
    feed("[");
    feed("[", { isComposing: true });
    feed("[");
    assert.equal(runs, 0);
  }));
