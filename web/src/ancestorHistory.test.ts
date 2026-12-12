import { test } from "bun:test";
import { assertEquals, assertStrictEquals } from "../../tools/test-assert.ts";
import { cachedAncestorSegment, clearLineageCache, setCachedAncestorSegment } from "./ancestorHistory";
import type { Envelope } from "./protocol";

function history(seq: number, text: string): Envelope {
  return {
    session_id: "ancestor",
    seq,
    kind: "update",
    update: { sessionUpdate: "user_message_chunk", content: { type: "text", text } },
  };
}

test("100 retired ancestor windows evict cold payloads while the latest cursor remains recoverable", () => {
  clearLineageCache();
  try {
    const text = "x".repeat(512 * 1024);
    for (let cycle = 0; cycle < 100; cycle++) {
      const child = `child-${cycle}`;
      const segment = {
        events: [history(11, `${cycle}:${text}`)],
        nextBeforeSeq: 11,
        isSealed: true,
        reachedStart: false,
      };
      setCachedAncestorSegment(child, "ancestor", 1, segment);
      assertStrictEquals(cachedAncestorSegment(child, "ancestor", 1), segment);
    }
    assertEquals(cachedAncestorSegment("child-0", "ancestor", 1) === undefined, true);
    assertEquals(cachedAncestorSegment("child-99", "ancestor", 1)?.nextBeforeSeq, 11);
  } finally {
    clearLineageCache();
  }
});

test("an oversized recoverable ancestor window leaves recent small windows available", () => {
  clearLineageCache();
  try {
    const segment = {
      events: [history(2, "recent")],
      nextBeforeSeq: 2,
      isSealed: true,
      reachedStart: false,
    };
    setCachedAncestorSegment("recent", "ancestor", 1, segment);
    setCachedAncestorSegment("large", "ancestor", 1, {
      ...segment,
      events: [history(2, "x".repeat(33 * 1024 * 1024))],
    });
    assertEquals(cachedAncestorSegment("large", "ancestor", 1) === undefined, true);
    assertStrictEquals(cachedAncestorSegment("recent", "ancestor", 1), segment);
  } finally {
    clearLineageCache();
  }
});
