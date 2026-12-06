import { test, expect } from "bun:test";
import { reviewNoteKeyAction } from "../ReviewInlineCommentBar";

const key = { key: "z", code: "KeyZ", keyCode: 0, isComposing: false, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, target: null };

test("Ask to revert uses Option-Command-Z, not browser reload or undo", () => {
  expect(reviewNoteKeyAction({ ...key, altKey: true })).toBe("revert");
  expect(reviewNoteKeyAction(key)).toBe("ignore");
  expect(reviewNoteKeyAction({ ...key, key: "r", code: "KeyR" })).toBe("ignore");
  expect(reviewNoteKeyAction({ ...key, key: "c", code: "KeyC", metaKey: false, ctrlKey: true })).toBe("ignore");
  expect(reviewNoteKeyAction({ ...key, altKey: true, isComposing: true })).toBe("ignore");
});
