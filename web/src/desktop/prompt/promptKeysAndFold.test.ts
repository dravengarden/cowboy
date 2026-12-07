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
import { foldPromptActions } from "./promptFold";
import { promptLayoutSignature } from "./PromptFoldRow";
import type { PromptChipSpec } from "./PromptChip";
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

test("fold keeps all visible inline keys when roomy and Steer yields before other chips", () => {
  const actions = [
    { id: "draft", width: 48, foldRank: 3 },
    { id: "steer", width: 65, foldRank: 0 },
    { id: "more", width: 40 },
    { id: "stop", width: 52 },
    { id: "send", width: 60 },
  ];
  assert.deepEqual(foldPromptActions(actions, 300, 4), []);
  assert.deepEqual(foldPromptActions(actions, 240, 4), ["steer"]);
  assert.deepEqual(foldPromptActions(actions, 155, 4), ["steer", "draft"]);
});

test("fold measurement ignores new render identities and paint, not layout changes", () => {
  const specs: PromptChipSpec[] = [
    { id: "compact", label: "Compact", reading: "51%", icon: null, onClick: () => {}, foldRank: 7 },
    { id: "stop", label: "Stop", icon: null, shortcut: "Mod+.", disabled: true, onClick: () => {} },
  ];
  const signature = promptLayoutSignature(specs);
  assert.equal(
    promptLayoutSignature(
      specs.map((s) => ({
        ...s,
        label: "Updated tooltip",
        disabled: true,
        active: true,
        onClick: () => {},
      })),
    ),
    signature,
  );
  const [compact, stop] = specs;
  assert.equal(
    promptLayoutSignature([compact!, { ...stop!, disabled: false, tone: "error" }]),
    signature,
  );
  for (const changed of [
    [{ ...compact!, reading: "100%" }, stop!],
    [compact!, { ...stop!, shortcut: "Mod+Enter" }],
    [{ ...compact!, foldRank: 2 }, stop!],
    [stop!, compact!],
    [compact!],
  ]) {
    assert.notEqual(promptLayoutSignature(changed), signature);
  }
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
