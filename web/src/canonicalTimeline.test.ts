import { test } from "bun:test";
import { assertEquals, assertStrictEquals } from "../../tools/test-assert.ts";
import type { Envelope } from "./protocol.ts";
import {
  dropEventsBefore,
  lastContextClearSeq,
  mergeCanonicalTimeline,
  snapshotJoinGap,
} from "./canonicalTimeline.ts";

function message(seq: number, text: string): Envelope {
  return {
    session_id: "session",
    seq,
    kind: "update",
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    },
  };
}

test("canonical history repairs an equal-sequence live message", () => {
  const prefix = message(1, "question");
  const replayCorrupted = message(2, "answer answer");
  const canonical = message(2, "answer");
  const suffix = message(3, "next");

  const merged = mergeCanonicalTimeline(
    [prefix, replayCorrupted, suffix],
    [canonical],
  );

  assertEquals(merged.map((event) => event.seq), [1, 2, 3]);
  assertStrictEquals(merged[0], prefix);
  assertStrictEquals(merged[1], canonical);
  assertStrictEquals(merged[2], suffix);
});

test("reconnect snapshot that overlaps the kept prefix needs no gap fill", () => {
  assertEquals(
    snapshotJoinGap(
      [message(1, "old"), message(80, "recent")],
      [message(80, "recent"), message(90, "tail")],
    ),
    null,
  );
});

test("a reconnect tail that does not overlap the kept prefix is a middle hole", () => {
  const prefix = message(5249, "answer");
  const tail = message(5953, "read");
  assertEquals(
    snapshotJoinGap([prefix], [tail, message(5960, "later")]),
    { beforeSeq: 5953, untilSeq: 5249 },
  );
  const merged = mergeCanonicalTimeline([prefix], [tail]);
  assertEquals(merged.map((event) => event.seq), [5249, 5953]);
});

test("an empty or older incoming window is not a join hole", () => {
  assertEquals(snapshotJoinGap([], [message(10, "tail")]), null);
  assertEquals(snapshotJoinGap([message(10, "kept")], []), null);
  assertEquals(
    snapshotJoinGap(
      [message(80, "kept")],
      [message(10, "older"), message(20, "older-tail")],
    ),
    null,
  );
});

test("the newest clear boundary in a run is found from the tail", () => {
  const cleared = (seq: number): Envelope => ({
    session_id: "session",
    seq,
    kind: "update",
    update: { sessionUpdate: "context_cleared", at: seq },
  });
  assertEquals(lastContextClearSeq([]), null);
  assertEquals(lastContextClearSeq([message(1, "a"), message(2, "b")]), null);
  assertEquals(
    lastContextClearSeq([
      message(1, "a"),
      cleared(2),
      message(3, "b"),
      cleared(4),
      message(5, "c"),
    ]),
    4,
  );
});

test("dropping rows before a boundary keeps identity when nothing is older", () => {
  const run = [message(4, "kept"), message(5, "tail")];
  assertStrictEquals(dropEventsBefore(run, 4), run);
  assertStrictEquals(dropEventsBefore(run, 1), run);
  assertEquals(dropEventsBefore(run, 5).map((event) => event.seq), [5]);
  assertEquals(dropEventsBefore(run, 6), []);
  assertEquals(dropEventsBefore([], 3), []);
});

test("agent_switch_does_not_drop_earlier_history", () => {
  const clear: Envelope = {
    session_id: "session", seq: 2, kind: "update",
    update: { sessionUpdate: "context_cleared" },
  };
  const switched: Envelope = {
    session_id: "session", seq: 4, kind: "update",
    update: { sessionUpdate: "agent_switched", provider: "claude" },
  };
  const history = [message(3, "before switch"), switched, message(5, "after switch")];
  assertEquals(lastContextClearSeq(history), null);
  const run = [message(1, "deleted"), clear, ...history];
  assertEquals(lastContextClearSeq(run), 2);
  assertEquals(dropEventsBefore(run, lastContextClearSeq(run)!), [clear, ...history]);
  assertEquals(mergeCanonicalTimeline([history[0]!], history.slice(1)), history);
});
