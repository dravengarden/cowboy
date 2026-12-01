import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import {
  isUnexpectedCaretZero,
  MdliveRebuildTracker,
} from "./richtextTelemetry.ts";

test("isUnexpectedCaretZero flags non-navigation jumps to offset 0 only", () => {
  assertEquals(
    isUnexpectedCaretZero({
      docChanged: true,
      selectionSet: true,
      prevHead: 25,
      nextHead: 0,
      docLenAfter: 26,
      userEvent: "input.type",
    }),
    true,
  );
  assertEquals(
    isUnexpectedCaretZero({
      docChanged: false,
      selectionSet: true,
      prevHead: 25,
      nextHead: 0,
      docLenAfter: 25,
      userEvent: "select.pointer",
    }),
    false,
  );
  assertEquals(
    isUnexpectedCaretZero({
      docChanged: true,
      selectionSet: true,
      prevHead: 1,
      nextHead: 0,
      docLenAfter: 0,
      userEvent: "delete.backward",
    }),
    false,
  );
  assertEquals(
    isUnexpectedCaretZero({
      docChanged: true,
      selectionSet: true,
      prevHead: 10,
      nextHead: 0,
      docLenAfter: 10,
      userEvent: "undo",
    }),
    false,
  );
});

test("MdliveRebuildTracker aggregates fast rebuilds and flushes cleanly", () => {
  let now = 10_000;
  const tracker = new MdliveRebuildTracker("desktop", "ed:test", () => now);
  tracker.record({
    reason: "init",
    durationMs: 1.5,
    docLines: 3,
    docLength: 40,
    decoCount: 6,
    activeLines: 1,
  });
  tracker.record({
    reason: "doc",
    durationMs: 0,
    docLines: 3,
    docLength: 41,
    decoCount: 6,
    activeLines: 0,
    composingDeferred: true,
  });
  now += 31_000;
  tracker.record({
    reason: "composing_end",
    durationMs: 2.2,
    docLines: 3,
    docLength: 45,
    decoCount: 8,
    activeLines: 1,
  });
  tracker.flushSummary();
  assertEquals(now, 41_000);
});

test("isUnexpectedCaretZero ignores Vim Normal moves and non-composing deletions", () => {
  // Vim `k` / `gg` programmatic cursor move to offset 0 without editing text
  assertEquals(
    isUnexpectedCaretZero({
      docChanged: false,
      selectionSet: true,
      prevHead: 75,
      nextHead: 0,
      docLenBefore: 201,
      docLenAfter: 201,
      userEvent: "programmatic",
      composing: false,
    }),
    false,
  );
  // Vim `d4j` deleting lines from offset 0 while not composing
  assertEquals(
    isUnexpectedCaretZero({
      docChanged: true,
      selectionSet: true,
      prevHead: 112,
      nextHead: 0,
      docLenBefore: 201,
      docLenAfter: 89,
      userEvent: "input.type.compose.start",
      composing: false,
    }),
    false,
  );
  // Genuine bug: composing/inserting text jumps caret to 0
  assertEquals(
    isUnexpectedCaretZero({
      docChanged: true,
      selectionSet: true,
      prevHead: 25,
      nextHead: 0,
      docLenBefore: 25,
      docLenAfter: 28,
      userEvent: "input.type.compose",
      composing: true,
    }),
    true,
  );
});
