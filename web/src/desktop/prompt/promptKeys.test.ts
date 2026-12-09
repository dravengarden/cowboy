import { test } from "bun:test";
import assert from "node:assert/strict";
import { isMac } from "../../platform";
import {
  confirmKey,
  REPEAT_CLEAR,
  REPEAT_COMPACT,
  REPEAT_DISCARD,
  REPEAT_STOP,
} from "./usePromptConfirmKeys";
import { reorderedPending } from "./usePendingListController";
import type { QueuedMessage } from "../../store/types";

function event(key: string, code: string, extras: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    key,
    code,
    keyCode: 0,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    target: null,
    ...extras,
  } as KeyboardEvent;
}
const mod = { metaKey: isMac, ctrlKey: !isMac };

test("dangerous prompt chords require a fresh repeat or Mod+Enter, not bare Enter, held keys, or IME", () => {
  assert.equal(confirmKey(event(".", "Period", mod), REPEAT_STOP, null).action, "confirm");
  assert.equal(
    confirmKey(event(">", "Period", { ...mod, shiftKey: true }), REPEAT_COMPACT, null).action,
    "confirm",
  );
  assert.equal(
    confirmKey(event("l", "KeyL", { ...mod, shiftKey: true }), REPEAT_CLEAR, null).action,
    "confirm",
  );
  assert.equal(confirmKey(event("Enter", "Enter", mod), REPEAT_CLEAR, null).action, "confirm");
  assert.equal(confirmKey(event("Enter", "Enter"), REPEAT_CLEAR, null).action, null);
  assert.equal(
    confirmKey(event("Enter", "Enter", { ...mod, repeat: true }), REPEAT_CLEAR, null).action,
    null,
  );
  assert.equal(
    confirmKey(event(".", "Period", { ...mod, isComposing: true }), REPEAT_STOP, null).action,
    null,
  );
  assert.equal(confirmKey(event("Escape", "Escape"), REPEAT_STOP, null).action, "cancel");
});

test("ZQ discard confirmation needs an exact new two-stroke sequence", () => {
  assert.equal(
    confirmKey(event("Q", "KeyQ", { shiftKey: true }), REPEAT_DISCARD, null).action,
    null,
  );
  const armed = confirmKey(event("Z", "KeyZ", { shiftKey: true }), REPEAT_DISCARD, null);
  assert.equal(armed.prefix, "Z");
  assert.equal(
    confirmKey(event("Q", "KeyQ", { shiftKey: true }), REPEAT_DISCARD, armed.prefix).action,
    "confirm",
  );
  assert.equal(
    confirmKey(event("Q", "KeyQ", { shiftKey: true, repeat: true }), REPEAT_DISCARD, armed.prefix)
      .action,
    null,
  );
});

test("queue order excludes native receipts and never reorders an unconfirmed row", () => {
  const row = (id: string, extra: Partial<QueuedMessage> = {}): QueuedMessage => ({
    id,
    text: id,
    attachments: [],
    ...extra,
  });
  const rows = [
    row("native", { currentTurn: true }),
    row("one"),
    row("two"),
    row("opt-three", { status: "pending" }),
  ];
  assert.deepEqual(reorderedPending(rows, "two", -1), ["two", "one", "opt-three"]);
  assert.equal(reorderedPending(rows, "two", 1), null);
  assert.equal(reorderedPending(rows, "native", 1), null);
});

test("wrong-target confirmation requires fresh Mod+Enter or M, never plain Enter or Space", () => {
  const action = (key: string, code: string, extras: Partial<KeyboardEvent> = {}) =>
    confirmKey(event(key, code, extras), undefined, null, "M").action;
  assert.equal(action("Enter", "Enter", mod), "confirm");
  assert.equal(action("Enter", "Enter", { ...mod, repeat: true }), null);
  assert.equal(action("Enter", "Enter"), null);
  assert.equal(action(" ", "Space"), null);
  assert.equal(action("m", "KeyM"), "alternative");
  assert.equal(action("m", "KeyM", mod), null);
  assert.equal(action("Escape", "Escape"), "cancel");
});
