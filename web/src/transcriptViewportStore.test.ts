import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  canRestoreTranscriptViewport,
  clearTranscriptViewport,
  createTranscriptViewportCheckpoint,
  getTranscriptViewport,
  resetTranscriptViewportStoreForTest,
  retainTranscriptViewportSessions,
  saveTranscriptViewport,
} from "./transcriptViewportStore.ts";

test("viewport positions are isolated by session and mode", () => {
  resetTranscriptViewportStoreForTest();
  saveTranscriptViewport({
    sessionId: "alpha",
    mode: "history",
    pageId: null,
    anchorKey: "message-10",
    anchorOffset: 120,
    scrollOffset: -420,
    following: false,
  }, 1_000);
  saveTranscriptViewport({
    sessionId: "alpha",
    mode: "page",
    pageId: "question-4",
    anchorKey: "message-14",
    anchorOffset: 80,
    scrollOffset: -260,
    following: false,
  }, 1_100);

  assertEquals(
    getTranscriptViewport("alpha", "history", 1_200)?.anchorKey,
    "message-10",
  );
  assertEquals(
    getTranscriptViewport("alpha", "page", 1_200)?.pageId,
    "question-4",
  );
  assertEquals(
    getTranscriptViewport("alpha", "page", 1_200)?.scrollOffset,
    -260,
  );
  assertEquals(getTranscriptViewport("beta", "history", 1_200), null);
});

test("clearing page position preserves history position", () => {
  resetTranscriptViewportStoreForTest();
  saveTranscriptViewport({
    sessionId: "alpha",
    mode: "history",
    pageId: null,
    anchorKey: "history-row",
    anchorOffset: 32,
    scrollOffset: -100,
    following: false,
  }, 1_000);
  saveTranscriptViewport({
    sessionId: "alpha",
    mode: "page",
    pageId: "question-1",
    anchorKey: "page-row",
    anchorOffset: 64,
    scrollOffset: -200,
    following: false,
  }, 1_000);

  clearTranscriptViewport("alpha", "page");

  assertEquals(getTranscriptViewport("alpha", "page", 1_100), null);
  assertEquals(
    getTranscriptViewport("alpha", "history", 1_100)?.anchorKey,
    "history-row",
  );
});

test("expired and removed-session positions are discarded", () => {
  resetTranscriptViewportStoreForTest();
  saveTranscriptViewport({
    sessionId: "expired",
    mode: "history",
    pageId: null,
    anchorKey: "old-row",
    anchorOffset: 0,
    scrollOffset: 0,
    following: false,
  }, 0);
  saveTranscriptViewport({
    sessionId: "gone",
    mode: "history",
    pageId: null,
    anchorKey: "gone-row",
    anchorOffset: 0,
    scrollOffset: 0,
    following: false,
  }, 24 * 60 * 60 * 1_000);

  assertEquals(
    getTranscriptViewport("expired", "history", 24 * 60 * 60 * 1_000 + 1),
    null,
  );
  retainTranscriptViewportSessions(new Set(["kept"]));
  assertEquals(
    getTranscriptViewport("gone", "history", 24 * 60 * 60 * 1_000 + 2),
    null,
  );
});

test("a page offset restores even without a DOM anchor", () => {
  saveTranscriptViewport({
    sessionId: "page-session",
    mode: "page",
    pageId: "question-31",
    anchorKey: null,
    anchorOffset: 0,
    scrollOffset: -420,
    following: false,
  });
  const saved = getTranscriptViewport("page-session", "page");
  assertEquals(
    canRestoreTranscriptViewport(saved, "page", "question-31"),
    true,
  );
  assertEquals(saved?.scrollOffset, -420);
  assertEquals(
    canRestoreTranscriptViewport(saved, "page", "question-32"),
    false,
  );
});

test("unmount checkpoints the reader's last offset without restoring an older anchor", () => {
  resetTranscriptViewportStoreForTest();
  const outgoing = createTranscriptViewportCheckpoint({
    sessionId: "outgoing",
    mode: "page",
    pageId: "question-1",
  });
  const oldAnchor = { attr: "data-key", key: "old-row", top: 84, self: false } as const;
  outgoing.save(-150, false, oldAnchor);
  outgoing.remember(-640, true);
  outgoing.remember(-643, false);
  assertEquals(getTranscriptViewport("outgoing", "page")?.anchorKey, "old-row");

  outgoing.savePending(false, oldAnchor);
  const saved = getTranscriptViewport("outgoing", "page");
  assertEquals(saved?.anchorKey, null);
  assertEquals(saved?.scrollOffset, -643);
  assertEquals(saved?.pageId, "question-1");
  assertEquals(getTranscriptViewport("incoming", "page"), null);
  assertEquals(outgoing.hasPending(), false);
});

test("detached layout compensation keeps the settled anchor for an outgoing viewport", () => {
  resetTranscriptViewportStoreForTest();
  const checkpoint = createTranscriptViewportCheckpoint({
    sessionId: "compensated",
    mode: "history",
    pageId: null,
  });
  const anchor = { attr: "data-key", key: "reading-row", top: 72, self: false } as const;
  checkpoint.remember(-700, true);
  checkpoint.save(-700, false, anchor);
  checkpoint.remember(-760, false);
  checkpoint.savePending(false, anchor);
  const saved = getTranscriptViewport("compensated", "history");
  assertEquals(saved?.anchorKey, "reading-row");
  assertEquals(saved?.scrollOffset, -760);
});
