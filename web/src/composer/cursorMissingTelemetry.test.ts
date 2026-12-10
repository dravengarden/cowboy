import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert";
import { cursorMissing, CursorMissingRate, type CursorObservation } from "./cursorMissingTelemetry";

const emptyNormal: CursorObservation = {
  owner: "sink",
  mode: "normal",
  nativeCaret: false,
  nativeSelection: false,
  vimPiece: true,
  nativeClass: false,
  focusedClass: false,
  empty: true,
};

test("the sink needs a visible Vim piece, not CM6's editable focus class", () => {
  assertEquals(cursorMissing(emptyNormal), false);
  assertEquals(cursorMissing({ ...emptyNormal, nativeClass: true, vimPiece: false }), true);
  assertEquals(cursorMissing({ ...emptyNormal, vimPiece: false }), true);
});

test("Insert and Vim-off can have a native caret or a native selection with no Vim piece", () => {
  for (const mode of ["insert", "off"] as const) {
    const content: CursorObservation = {
      ...emptyNormal,
      owner: "content",
      mode,
      vimPiece: false,
      nativeClass: mode === "insert",
      focusedClass: true,
    };
    assertEquals(cursorMissing(content), true);
    assertEquals(cursorMissing({ ...content, nativeCaret: true }), false);
    assertEquals(cursorMissing({ ...content, nativeSelection: true }), false);
  }
});

test("cursor incidents are bounded even when focus moves between editor lifetimes", () => {
  const rate = new CursorMissingRate();
  assertEquals(rate.admit(0), true);
  assertEquals(rate.admit(300), false);
  assertEquals(rate.admit(59_999), false);
  assertEquals(rate.admit(60_000), true);
});
