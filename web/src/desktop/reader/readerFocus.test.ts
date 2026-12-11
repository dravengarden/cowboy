import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserProductTheme } from "../../browserProductTheme";
import type { RenderItem } from "../../derive";
import { FollowBar } from "./DesktopConversationReader";
import type { DockDensity } from "./DockOverflowPopover";
import { readFileSync } from "node:fs";
import {
  focusPointerRow,
  readerCursorForKey,
  readerFocusKeyAction,
  readerFocusTarget,
  shouldFocusReaderItemOnClick,
  type ReaderMessageCursor,
} from "./useDesktopReaderController";

const items: RenderItem[] = [
  { kind: "message", key: "1", role: "user", chunks: [{ type: "text", text: "First" }] },
  { kind: "thought", key: "2", sections: ["Planning"] },
  { kind: "message", key: "3", role: "assistant", chunks: [{ type: "text", text: "Reply" }] },
  {
    kind: "message",
    key: "4",
    role: "user",
    chunks: [{ type: "image", src: "blob:example", alt: "Screenshot" }],
  },
];
const messages = items.filter((item) => item.kind === "message");
const copyable = { copy: true, fork: false, resource: false };
const noop = () => {};

const stroke = (code: string, overrides: Partial<KeyboardEvent> = {}) =>
  ({
    code,
    key: "Process",
    keyCode: 229,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    target: null,
    ...overrides,
  }) as KeyboardEvent;

function cursorAt(key: string | null, capabilities = copyable, hasMessageAction = false) {
  return readerCursorForKey("session", items, messages, key, capabilities, hasMessageAction);
}

function renderDock(cursor: ReaderMessageCursor | null, densityOverride: DockDensity = "full") {
  return renderToStaticMarkup(
    createElement(
      BrowserProductTheme,
      null,
      createElement(FollowBar, {
        densityOverride,
        following: cursor === null,
        newCount: 0,
        onClick: noop,
        cursor,
        messages,
        onMessageAction: noop,
        onClearCursor: noop,
        onJump: noop,
        projection: "history",
        onToggleProjection: noop,
        lifecycle: { stop: { busy: true, open: noop }, clear: { open: noop } },
      }),
    ),
  );
}

const caps = (html: string) => (html.match(/<kbd\b/g) ?? []).length;

test("pane reading does not infer a focus cursor or display message verbs at any width", () => {
  const cursor = cursorAt(null, { copy: true, fork: true, resource: true }, true);
  assert.equal(cursor, null);
  for (const density of ["full", "compact", "narrow"] as const) {
    const html = renderDock(cursor, density);
    assert.doesNotMatch(html, /data-reader-cursor-controls=""|Open resource in this message/);
    assert.equal(caps(html), 7);
    assert.match(html, /data-message-jump-trigger/);
    assert.match(html, /Switch to Explore view \(V\)/);
    assert.match(html, /data-dock-action="stop"/);
    assert.match(html, /data-dock-action="clear"/);
  }
  // Line and page keys are still viewport motions in this state.
  for (const code of ["KeyJ", "KeyK"]) {
    assert.equal(readerFocusKeyAction(stroke(code), false, null), null);
  }
  for (const code of ["KeyD", "KeyU"]) {
    assert.equal(readerFocusKeyAction(stroke(code, { ctrlKey: true }), false, null), null);
  }
});

test("jump, Shift+J/K, Enter, and bracket-message chords acquire explicit focus", () => {
  const jumped = cursorAt("3")!;
  assert.equal(jumped.key, "3");
  assert.equal(jumped.index, 2);
  assert.equal(jumped.total, 3);
  assert.match(renderDock(jumped), /data-reader-cursor-controls=""/);
  const nearest = "3";
  for (const event of [
    stroke("KeyJ", { shiftKey: true }),
    stroke("KeyK", { shiftKey: true }),
    stroke("Enter"),
  ]) {
    const action = readerFocusKeyAction(event, false, null);
    assert(action?.kind === "focus");
    assert.equal(readerFocusTarget(items, null, nearest, action.delta, action.messagesOnly), "3");
  }
  for (const [bracket, delta] of [
    ["BracketLeft", -1],
    ["BracketRight", 1],
  ] as const) {
    const prefix = readerFocusKeyAction(stroke(bracket), false, null);
    assert.deepEqual(prefix, { kind: "prefix", delta });
    const action = readerFocusKeyAction(stroke("KeyM"), false, delta);
    assert(action?.kind === "focus");
    assert.deepEqual(
      readerFocusKeyAction(stroke("KeyM", { shiftKey: true }), false, delta),
      action,
    );
    assert.equal(readerFocusTarget(items, null, nearest, action.delta, action.messagesOnly), "3");
    assert.deepEqual(readerFocusKeyAction(stroke("KeyG"), false, delta), { kind: "agent", delta });
  }
});

test("item focus steps in chronological order, keeps page scrolling, and Esc returns to reading", () => {
  let cursor = cursorAt("1");
  for (const [code, expected] of [
    ["KeyJ", "2"],
    ["KeyJ", "3"],
    ["KeyK", "2"],
    ["KeyK", "1"],
    ["KeyK", "1"],
  ] as const) {
    const action = readerFocusKeyAction(stroke(code), cursor !== null, null);
    assert(action?.kind === "focus");
    const target = readerFocusTarget(
      items,
      cursor?.key ?? null,
      null,
      action.delta,
      action.messagesOnly,
    );
    cursor = cursorAt(target);
    assert.equal(cursor?.key, expected);
  }
  // Message-wise motion skips a card while ordinary focused j/k can visit it.
  assert.equal(readerFocusTarget(items, "1", null, 1, true), "3");
  assert.equal(readerFocusTarget(items, "3", null, -1, true), "1");
  for (const code of ["KeyD", "KeyU"]) {
    assert.equal(readerFocusKeyAction(stroke(code, { ctrlKey: true }), true, null), null);
    assert.equal(cursor?.key, "1");
  }
  assert.deepEqual(readerFocusKeyAction(stroke("Escape"), true, null), { kind: "clear" });
  cursor = cursorAt(null);
  assert.doesNotMatch(renderDock(cursor), /data-reader-cursor-controls=""/);
  assert.equal(readerFocusKeyAction(stroke("Escape"), false, null), null);
});

test("Open is present only for real resources, even if a generic action callback is supplied", () => {
  const plain = cursorAt("3", copyable, true)!;
  assert(!plain.actions.includes("o"));
  const resource = cursorAt("4", { copy: false, fork: false, resource: true })!;
  assert(resource.actions.includes("o"));
  for (const density of ["full", "compact", "narrow"] as const) {
    const textDock = renderDock(plain, density);
    assert.match(textDock, /data-reader-cursor-controls=""/);
    assert.equal(caps(textDock), 12);
    assert.doesNotMatch(textDock, /Open resource in this message/);
    assert.equal(caps(renderDock(resource, density)), 13);
    assert.match(renderDock(resource, density), /Open resource in this message \(o\)/);
  }
});

test("the L message verb keeps its key and uses the accessible document name and glyph", () => {
  const cursor = cursorAt("3")!;
  assert(cursor.actions.includes("L"));
  for (const density of ["full", "compact", "narrow"] as const) {
    const html = renderDock(cursor, density);
    const open = html.match(/<button[^>]*aria-label="Open this message as a document \(L\)"[^>]*>[\s\S]*?<\/button>/)?.[0];
    assert(open);
    assert.match(open, /data-testid="DescriptionOutlinedIcon"/);
    assert.match(open, /<kbd\b/);
    assert.doesNotMatch(open, /disabled=""/);
  }
});

test("focus has session identity, clears on removal, and ignores IME and copy chords", () => {
  const first = cursorAt("3")!;
  const sibling = readerCursorForKey("other-session", items, messages, "3", copyable, false)!;
  assert.notEqual(first.id, sibling.id);
  assert.equal(
    readerCursorForKey(
      "session",
      items.filter((item) => item.key !== "3"),
      messages,
      "3",
      copyable,
      false,
    ),
    null,
  );
  for (const code of ["KeyJ", "KeyK", "Enter", "Escape", "BracketRight", "KeyM"]) {
    assert.equal(readerFocusKeyAction(stroke(code, { isComposing: true }), true, 1), null);
  }
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }]) {
    assert.equal(readerFocusKeyAction(stroke("KeyC", modifiers), true, null), null);
  }
});

test("pointer clicks focus without scrolling and ignore multi-click word/line selection", () => {
  const baseClick = {
    defaultPrevented: false,
    button: 0,
    detail: 1,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    clientX: 120,
    clientY: 240,
    target: null as unknown as EventTarget,
  };
  assert.equal(shouldFocusReaderItemOnClick(baseClick, { x: 120, y: 240 }, ""), true);
  assert.equal(shouldFocusReaderItemOnClick({ ...baseClick, detail: 2 }, { x: 120, y: 240 }, ""), false);
  assert.equal(shouldFocusReaderItemOnClick({ ...baseClick, detail: 3 }, { x: 120, y: 240 }, ""), false);
  assert.equal(shouldFocusReaderItemOnClick(baseClick, { x: 120, y: 240 }, "selected"), false);
  assert.equal(shouldFocusReaderItemOnClick(baseClick, { x: 130, y: 240 }, ""), false);

  const calls: string[] = [];
  const row = {
    focus(options?: FocusOptions) {
      calls.push(`focus:${options?.preventScroll === true}`);
    },
    scrollIntoView() {
      calls.push("scrollIntoView");
    },
  } as unknown as HTMLElement;
  focusPointerRow(row, false);
  focusPointerRow(row, true);
  assert.deepEqual(calls, ["focus:true"]);

  const source = readFileSync(new URL("./useDesktopReaderController.ts", import.meta.url), "utf8");
  assert.match(
    source,
    /if \(row && pointer\) \{\s*(?:\/\/[^\n]*\n\s*)*focusPointerRow\(row, pointer\.preserveControlFocus\);\s*return;\s*\}/,
  );
});

test("transcript v is physical and case sensitive; find and brace strokes use the right character", async () => {
  const { transcriptVimEntryKey, transcriptVimMotionKey } = await import("./useTranscriptVimSelect");
  assert(transcriptVimEntryKey(stroke("KeyV")));
  assert(!transcriptVimEntryKey(stroke("KeyV", { shiftKey: true })));
  assert(!transcriptVimEntryKey(stroke("KeyV", { ctrlKey: true })));
  assert(!transcriptVimEntryKey(stroke("KeyV", { metaKey: true })));
  assert(!transcriptVimEntryKey(stroke("KeyV", { isComposing: true })));
  assert.equal(transcriptVimMotionKey(stroke("BracketLeft", { shiftKey: true }), "i"), "{");
  assert.equal(transcriptVimMotionKey(stroke("BracketRight", { shiftKey: true }), null), "}");
  assert.equal(transcriptVimMotionKey(stroke("KeyV", { shiftKey: true }), null), "V");
  assert.equal(transcriptVimMotionKey(stroke("KeyD", { ctrlKey: true }), null), "Ctrl+d");
  assert.equal(transcriptVimMotionKey(stroke("KeyH", { ctrlKey: true }), null), null);
  assert.equal(transcriptVimMotionKey(stroke("KeyX", { key: "中", keyCode: 0 }), "f"), "中");
  assert.equal(transcriptVimMotionKey(stroke("KeyC", { metaKey: true }), null), null);
  assert.equal(transcriptVimMotionKey(stroke("KeyF", { isComposing: true }), null), null);
});

test("reader vim status publication is owner-scoped and unchanged motions do not wake status", async () => {
  const { createTranscriptVimStatusStore } = await import("./transcriptVimSelectStore");
  const store = createTranscriptVimStatusStore();
  const left = {};
  const right = {};
  const reading = { sessionId: "left", mode: "caret" as const, count: 0, pending: null, searching: false };
  let changes = 0;
  const unsubscribe = store.subscribe(() => { changes++; });
  store.set(left, reading);
  store.set(left, { ...reading });
  assert.equal(changes, 1);
  store.set(right, { ...reading, sessionId: "right", mode: "visual" });
  store.clear(left);
  assert.equal(store.snapshot()?.sessionId, "right");
  assert.equal(changes, 2);
  store.clear(right);
  assert.equal(store.snapshot(), null);
  assert.equal(changes, 3);
  unsubscribe();
});
