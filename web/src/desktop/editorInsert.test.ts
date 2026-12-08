import { test } from "bun:test";
import assert from "node:assert/strict";
import { getActiveSessionId, setActiveSessionId } from "../controlPlane";
import {
  cancelPendingDesktopEditorInsert,
  DESKTOP_EDITOR_INSERT_EVENT,
  scheduleDesktopEditorInsertForSession,
} from "./editorInsert";

function withFixture(run: (fixture: {
  ready: (value: boolean) => void;
  frame: (ms?: number) => void;
  counts: () => number[];
  outside: () => void;
  modal: (open: boolean) => void;
}) => void): void {
  const previous = getActiveSessionId();
  const now = Date.now;
  let time = 0;
  let visible = false;
  let dialog = false;
  let focused = 0;
  let inserted = 0;
  let regionFocused = 0;
  let nextId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const listeners = new Set<(event: unknown) => void>();
  const editor = {
    getClientRects: () => visible ? [{}] : [],
    focus: () => { focused++; },
  };
  const region = {
    dataset: { desktopPromptSession: "created" },
    querySelector: (selector: string) => selector === ".cm-content" ? editor : null,
    focus: () => { regionFocused++; },
    dispatchEvent: (event: Event) => {
      assert.equal(event.type, DESKTOP_EDITOR_INSERT_EVENT);
      inserted++;
      return true;
    },
  };
  const layer = { closest: () => null, matches: () => false };
  const globals = {
    document: {
      querySelector: () => region,
      querySelectorAll: () => dialog ? [layer] : [],
      addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: unknown) => void) => listeners.delete(listener),
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++nextId, callback);
      return nextId;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    Element: class {},
  };
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  setActiveSessionId("created");
  try {
    Object.assign(globalThis, globals);
    Date.now = () => time;
    run({
      ready: (value) => { visible = value; },
      frame: (ms = 16) => {
        time += ms;
        const batch = [...frames.values()];
        frames.clear();
        for (const callback of batch) callback(time);
      },
      counts: () => [regionFocused, inserted, focused, frames.size, listeners.size],
      outside: () => { for (const listener of listeners) listener({ target: null }); },
      modal: (open) => { dialog = open; },
    });
  } finally {
    cancelPendingDesktopEditorInsert();
    Date.now = now;
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    setActiveSessionId(previous);
  }
}

test("creation waits for the closing dialog and visible editor, then inserts once", () => {
  withFixture(({ ready, frame, counts, modal }) => {
    modal(true);
    scheduleDesktopEditorInsertForSession("created");
    ready(true);
    frame();
    assert.deepEqual(counts(), [0, 0, 0, 1, 1]);
    modal(false);
    ready(false);
    frame();
    assert.deepEqual(counts(), [0, 0, 0, 1, 1]);
    ready(true);
    frame();
    frame();
    assert.deepEqual(counts(), [1, 1, 1, 0, 0]);
  });
});

test("creation handoff cancels without leaking frames or pointer listeners", () => {
  for (const reason of ["explicit", "outside", "expiry", "session", "modal"]) {
    withFixture(({ ready, frame, counts, outside, modal }) => {
      scheduleDesktopEditorInsertForSession("created");
      if (reason === "explicit") cancelPendingDesktopEditorInsert();
      if (reason === "outside") outside();
      if (reason === "expiry") frame(3000);
      if (reason === "session") setActiveSessionId("other");
      if (reason === "modal") {
        modal(true);
        frame();
      }
      ready(true);
      frame();
      assert.deepEqual(counts(), [0, 0, 0, 0, 0], reason);
    });
  }
});
