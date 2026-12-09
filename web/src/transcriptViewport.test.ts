import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  columnReverseVisualFirstRowIndex,
  conversationEmptyPresentation,
  historyPrefetchTransition,
  wheelHistoryPrefetch,
  deferHistoryPrepend,
  isVisibleScrollbackBoundaryTerminal,
  magneticHapticTransition,
  restoredTranscriptFollowing,
  scrollbackBoundaryRequestKey,
  scrollbackFillRemaining,
  scrollbackReplacementFromTop,
  shouldBackfillTranscriptViewport,
  shouldAllowTranscriptViewportBackfill,
  shouldContinueScrollbackFill,
  shouldContinueTranscriptViewportRestore,
  shouldWaitForMissingRestoreAnchor,
  TRANSCRIPT_VIEWPORT_RESTORE_MAX_DURATION_MS,
  shouldMagnetizeTranscript,
  shouldMaskRestoringTranscript,
  shouldPrefetchVisibleScrollbackBoundary,
  shouldRecoverUnrenderableHistory,
  shouldShowClearedConversationEmptyState,
  shouldShowFreshSessionEmptyState,
  shouldShowScrollbackLoadingSkeleton,
  transcriptRestoreTargetOffset,
  transcriptScrollSettleDecision,
  transcriptViewportRestoreTimedOut,
  visibleTranscriptTopGap,
} from "./transcriptViewport.ts";

test("visible scrollback bootstrap rearms when the cursor advances", () => {
  const current = scrollbackBoundaryRequestKey({
    sessionId: "sess-1",
    managed: true,
    pageId: null,
    beforeSeq: 80_000,
  });
  assertEquals(
    scrollbackBoundaryRequestKey({
      sessionId: "sess-1",
      managed: true,
      pageId: null,
      beforeSeq: 80_000,
    }),
    current,
  );
  assertEquals(
    scrollbackBoundaryRequestKey({
      sessionId: "sess-1",
      managed: true,
      pageId: null,
      beforeSeq: 79_000,
    }) === current,
    false,
  );
});

test("a visible scrollback boundary prefetches once after restoration", () => {
  const visible = {
    managed: true,
    restoring: false,
    requested: false,
    busy: false,
    reachedStart: false,
    beforeSeq: 80_000,
    viewportTop: 100,
    viewportBottom: 900,
    boundaryTop: 108,
    boundaryBottom: 240,
  };
  assertEquals(shouldPrefetchVisibleScrollbackBoundary(visible), true);
  assertEquals(
    shouldPrefetchVisibleScrollbackBoundary({
      ...visible,
      boundaryTop: 899,
      boundaryBottom: 1_031,
    }),
    false,
  );
  assertEquals(
    shouldPrefetchVisibleScrollbackBoundary({
      ...visible,
      boundaryTop: -31,
      boundaryBottom: 101,
    }),
    false,
  );
  assertEquals(
    shouldPrefetchVisibleScrollbackBoundary({ ...visible, restoring: true }),
    false,
  );
  assertEquals(
    shouldPrefetchVisibleScrollbackBoundary({ ...visible, requested: true }),
    false,
  );
  assertEquals(
    shouldPrefetchVisibleScrollbackBoundary({ ...visible, busy: true }),
    false,
  );
  assertEquals(
    shouldPrefetchVisibleScrollbackBoundary({ ...visible, reachedStart: true }),
    false,
  );
});

test("scrollback skeleton is replaced by measured older content", () => {
  assertEquals(
    scrollbackFillRemaining({
      targetHeight: 360,
      baseScrollHeight: 2_000,
      currentScrollHeight: 2_520,
      skeletonHeight: 240,
    }),
    80,
  );
  assertEquals(
    scrollbackFillRemaining({
      targetHeight: 360,
      baseScrollHeight: 2_000,
      currentScrollHeight: 2_520,
      skeletonHeight: 120,
    }),
    0,
  );
});

test("cleared conversation empty state yields to new content", () => {
  assertEquals(
    shouldShowClearedConversationEmptyState(["message", "cleared"]),
    true,
  );
  assertEquals(
    shouldShowClearedConversationEmptyState(["cleared", "lifecycle"]),
    true,
  );
  assertEquals(
    shouldShowClearedConversationEmptyState(["cleared", "message"]),
    false,
  );
  assertEquals(shouldShowClearedConversationEmptyState([]), false);
});

test("a booting agent is never described as ready", () => {
  // The regression this function exists for: clearing a conversation restarts
  // the agent, so the cleared empty state is on screen WHILE status is
  // "starting". It kept its own wording but must not claim readiness.
  assertEquals(
    conversationEmptyPresentation({
      status: "starting",
      itemCount: 1,
      optimisticCount: 0,
      cleared: true,
      fresh: false,
    }),
    { kind: "cleared", preparing: true },
  );
  assertEquals(
    conversationEmptyPresentation({
      status: "running",
      itemCount: 1,
      optimisticCount: 0,
      cleared: true,
      fresh: false,
    }),
    { kind: "cleared", preparing: false },
  );
  // A brand-new session has no items at all: startup IS the whole state.
  assertEquals(
    conversationEmptyPresentation({
      status: "starting",
      itemCount: 0,
      optimisticCount: 0,
      cleared: false,
      fresh: false,
    }),
    { kind: "preparing", preparing: true },
  );
  assertEquals(
    conversationEmptyPresentation({
      status: "running",
      itemCount: 0,
      optimisticCount: 0,
      cleared: false,
      fresh: true,
    }),
    { kind: "ready", preparing: false },
  );
  // A startup that failed before any conversation stays a startup page.
  assertEquals(
    conversationEmptyPresentation({
      status: "crashed",
      itemCount: 0,
      optimisticCount: 0,
      cleared: false,
      fresh: false,
      unstarted: true,
    }),
    { kind: "blocked", preparing: false },
  );
  // A crash after real conversation (or a cleared one) is not a startup.
  for (const input of [{ unstarted: false, cleared: false }, { unstarted: true, cleared: true }]) {
    assertEquals(
      conversationEmptyPresentation({
        status: "crashed",
        itemCount: 0,
        optimisticCount: 0,
        fresh: false,
        ...input,
      })?.kind === "blocked",
      false,
    );
  }
  // An optimistic bubble is conversation: a prompt queued during startup
  // replaces every empty state the moment it is painted.
  assertEquals(
    conversationEmptyPresentation({
      status: "starting",
      itemCount: 0,
      optimisticCount: 1,
      cleared: false,
      fresh: false,
    }),
    null,
  );
  assertEquals(
    conversationEmptyPresentation({
      status: "running",
      itemCount: 4,
      optimisticCount: 0,
      cleared: false,
      fresh: false,
    }),
    null,
  );
});

test("mounted scrollback content hands the viewport to real rows", () => {
  assertEquals(
    scrollbackReplacementFromTop({
      currentFromTop: 0,
      boundaryHeight: 132,
      mountedContent: true,
    }),
    132,
  );
  assertEquals(
    scrollbackReplacementFromTop({
      currentFromTop: 180,
      boundaryHeight: 132,
      mountedContent: true,
    }),
    null,
  );
  assertEquals(
    scrollbackReplacementFromTop({
      currentFromTop: 0,
      boundaryHeight: 132,
      mountedContent: false,
    }),
    null,
  );
});

test("scrollback heuristic fills only a nearby unfinished skeleton", () => {
  const base = {
    remaining: 120,
    loadedRows: 10,
    minimumRows: 10,
    fromTop: 300,
    viewportHeight: 800,
    reachedStart: false,
    loadingOlder: false,
    beforeSeq: 80_000,
  };
  assertEquals(shouldContinueScrollbackFill(base), true);
  assertEquals(shouldContinueScrollbackFill({ ...base, remaining: 20 }), false);
  assertEquals(
    shouldContinueScrollbackFill({ ...base, remaining: 20, loadedRows: 9 }),
    true,
  );
  assertEquals(
    shouldContinueScrollbackFill({ ...base, fromTop: 2_500 }),
    false,
  );
  assertEquals(
    shouldContinueScrollbackFill({ ...base, reachedStart: true }),
    false,
  );
});

test("mobile transcript refills when an iPad viewport grows", () => {
  assertEquals(
    shouldBackfillTranscriptViewport({
      managed: true,
      allowed: true,
      desktop: false,
      fromResize: true,
      reachedStart: false,
      loadingOlder: false,
      beforeSeq: 854_903,
      scrollHeight: 760,
      clientHeight: 1_020,
      loadingFillHeight: 260,
    }),
    true,
  );
});

test("empty transcript copy is reserved for a truly fresh session", () => {
  assertEquals(
    shouldShowFreshSessionEmptyState({
      loading: false,
      itemCount: 0,
      isLive: true,
      busy: false,
      reachedStart: true,
      timelineEventCount: 2,
    }),
    true,
  );
  assertEquals(
    shouldShowFreshSessionEmptyState({
      loading: false,
      itemCount: 0,
      isLive: true,
      busy: false,
      reachedStart: false,
      timelineEventCount: 200,
    }),
    false,
  );
  assertEquals(
    shouldShowFreshSessionEmptyState({
      loading: false,
      itemCount: 0,
      isLive: true,
      busy: true,
      reachedStart: true,
      timelineEventCount: 0,
    }),
    false,
  );
});

test("an unrenderable durable tail jumps to a question boundary", () => {
  const tail = {
    managed: true,
    itemCount: 0,
    timelineEventCount: 200,
    reachedStart: false,
    loadingOlder: false,
    beforeSeq: 994_143,
  };
  assertEquals(shouldRecoverUnrenderableHistory(tail), true);
  assertEquals(
    shouldRecoverUnrenderableHistory({ ...tail, itemCount: 1 }),
    false,
  );
  assertEquals(
    shouldRecoverUnrenderableHistory({ ...tail, reachedStart: true }),
    false,
  );
});

test("a hole above the first real row keeps viewport refill going", () => {
  const base = {
    managed: true,
    allowed: true,
    desktop: false,
    fromResize: false,
    reachedStart: false,
    loadingOlder: false,
    beforeSeq: 854_903,
    scrollHeight: 1_400,
    clientHeight: 1_020,
    loadingFillHeight: 12,
  };
  assertEquals(
    shouldBackfillTranscriptViewport({ ...base, visibleTopGap: 220 }),
    true,
  );
  assertEquals(
    shouldBackfillTranscriptViewport({ ...base, visibleTopGap: 8 }),
    false,
  );
  assertEquals(
    visibleTranscriptTopGap({
      viewportTop: 100,
      paddingTop: 12,
      firstContentTop: 332,
    }),
    220,
  );
});

test("column-reverse gap measurement starts from the visual top row", () => {
  // Rows are newest-first in DOM order. Measuring index 0 would treat the
  // newest row near the composer as a large empty area above the transcript.
  assertEquals(columnReverseVisualFirstRowIndex(3), 2);
  assertEquals(columnReverseVisualFirstRowIndex(0), null);
  const newestFirstTops = [820, 340, 92];
  const visualFirstIndex = columnReverseVisualFirstRowIndex(
    newestFirstTops.length,
  );
  assertEquals(
    visibleTranscriptTopGap({
      viewportTop: 80,
      paddingTop: 12,
      firstContentTop: visualFirstIndex === null
        ? null
        : newestFirstTops[visualFirstIndex] ?? null,
    }),
    0,
  );
});

test("Desktop keeps its scrollback skeleton during viewport backfill", () => {
  const backfill = {
    managed: true,
    desktop: true,
    backfillingViewport: true,
    beforeSeq: 80_000,
    reachedStart: false,
  };
  assertEquals(shouldShowScrollbackLoadingSkeleton(backfill), true);
  assertEquals(
    shouldShowScrollbackLoadingSkeleton({ ...backfill, desktop: false }),
    false,
  );
  assertEquals(
    shouldShowScrollbackLoadingSkeleton({ ...backfill, beforeSeq: null }),
    false,
  );
  assertEquals(
    shouldShowScrollbackLoadingSkeleton({ ...backfill, reachedStart: true }),
    false,
  );
});

test("viewport restoration synchronizes live windowing with follow intent", () => {
  assertEquals(
    restoredTranscriptFollowing({
      canRestore: true,
      savedFollowing: false,
      mode: "history",
    }),
    false,
  );
  assertEquals(
    restoredTranscriptFollowing({
      canRestore: true,
      savedFollowing: true,
      mode: "history",
    }),
    true,
  );
  assertEquals(
    restoredTranscriptFollowing({
      canRestore: false,
      savedFollowing: false,
      mode: "history",
    }),
    true,
  );
  assertEquals(
    restoredTranscriptFollowing({
      canRestore: false,
      savedFollowing: true,
      mode: "page",
    }),
    false,
  );
});

test("Desktop masks intermediate pages while restoring a detached viewport", () => {
  const restoring = {
    desktop: true,
    canRestore: true,
    savedFollowing: false,
  };
  assertEquals(shouldMaskRestoringTranscript(restoring), true);
  assertEquals(
    shouldMaskRestoringTranscript({ ...restoring, desktop: false }),
    false,
  );
  assertEquals(
    shouldMaskRestoringTranscript({ ...restoring, canRestore: false }),
    false,
  );
  assertEquals(
    shouldMaskRestoringTranscript({ ...restoring, savedFollowing: true }),
    false,
  );
});

test("detached viewport restore waits for deep paging but remains bounded", () => {
  assertEquals(
    shouldContinueTranscriptViewportRestore({ tries: 90, stableFrames: 0 }),
    true,
  );
  assertEquals(
    shouldContinueTranscriptViewportRestore({ tries: 30, stableFrames: 8 }),
    false,
  );
  assertEquals(
    shouldContinueTranscriptViewportRestore({ tries: 480, stableFrames: 0 }),
    false,
  );
  assertEquals(
    transcriptViewportRestoreTimedOut({ tries: 480, stableFrames: 0 }),
    true,
  );
  assertEquals(
    transcriptViewportRestoreTimedOut({ tries: 480, stableFrames: 8 }),
    false,
  );
});

test("viewport backfill stops after a detached restore is revealed", () => {
  assertEquals(
    shouldAllowTranscriptViewportBackfill({
      following: false,
      restoring: true,
    }),
    true,
  );
  assertEquals(
    shouldAllowTranscriptViewportBackfill({
      following: false,
      restoring: false,
    }),
    false,
  );
  assertEquals(
    shouldAllowTranscriptViewportBackfill({
      following: true,
      restoring: false,
    }),
    true,
  );
});

test("mounted skeleton height drives incremental viewport refill", () => {
  const base = {
    managed: true,
    allowed: true,
    desktop: false,
    fromResize: false,
    reachedStart: false,
    loadingOlder: false,
    beforeSeq: 854_903,
    scrollHeight: 1_020,
    clientHeight: 1_020,
  };
  assertEquals(
    shouldBackfillTranscriptViewport({ ...base, loadingFillHeight: 180 }),
    true,
  );
  assertEquals(
    shouldBackfillTranscriptViewport({ ...base, loadingFillHeight: 12 }),
    false,
  );
  assertEquals(
    shouldBackfillTranscriptViewport({ ...base, loadingFillHeight: null }),
    true,
  );
});

test("viewport resize refill leaves Desktop navigation unchanged", () => {
  assertEquals(
    shouldBackfillTranscriptViewport({
      managed: true,
      allowed: true,
      desktop: true,
      fromResize: true,
      reachedStart: false,
      loadingOlder: false,
      beforeSeq: 854_903,
      scrollHeight: 760,
      clientHeight: 1_020,
      loadingFillHeight: 260,
    }),
    false,
  );
});

test("transcript refill stops while a page is loading or history is exhausted", () => {
  const base = {
    managed: true,
    allowed: true,
    desktop: false,
    fromResize: true,
    beforeSeq: 854_903,
    scrollHeight: 760,
    clientHeight: 1_020,
    loadingFillHeight: 260,
  };
  assertEquals(
    shouldBackfillTranscriptViewport({
      ...base,
      reachedStart: false,
      loadingOlder: true,
    }),
    false,
  );
  assertEquals(
    shouldBackfillTranscriptViewport({
      ...base,
      reachedStart: true,
      loadingOlder: false,
    }),
    false,
  );
  assertEquals(
    shouldBackfillTranscriptViewport({
      ...base,
      allowed: false,
      reachedStart: false,
      loadingOlder: false,
    }),
    false,
  );
});

test("history prefetch requests once per entry into the top threshold", () => {
  assertEquals(
    historyPrefetchTransition({
      managed: true,
      detached: true,
      armed: true,
      fromTop: 100,
      threshold: 500,
    }),
    { armed: false, request: true },
  );
  assertEquals(
    historyPrefetchTransition({
      managed: true,
      detached: true,
      armed: false,
      fromTop: 100,
      threshold: 500,
    }),
    { armed: false, request: false },
  );
  assertEquals(
    historyPrefetchTransition({
      managed: true,
      detached: true,
      armed: false,
      fromTop: 800,
      threshold: 500,
    }),
    { armed: true, request: false },
  );
});

test("page projection never invokes transcript-managed history loading", () => {
  assertEquals(
    shouldBackfillTranscriptViewport({
      managed: false,
      allowed: true,
      desktop: false,
      fromResize: false,
      reachedStart: false,
      loadingOlder: false,
      beforeSeq: 854_903,
      scrollHeight: 320,
      clientHeight: 1_020,
      loadingFillHeight: 700,
    }),
    false,
  );
  assertEquals(
    historyPrefetchTransition({
      managed: false,
      detached: true,
      armed: true,
      fromTop: 0,
      threshold: 2_040,
    }),
    { armed: false, request: false },
  );
});

test("history magnetizes at the live edge after the gesture settles", () => {
  assertEquals(
    shouldMagnetizeTranscript({
      history: true,
      working: false,
      detached: true,
      touching: false,
      fromBottom: 36,
      threshold: 48,
    }),
    true,
  );
  assertEquals(
    shouldMagnetizeTranscript({
      history: true,
      working: false,
      detached: true,
      touching: true,
      fromBottom: 36,
      threshold: 48,
    }),
    false,
  );
});

test("touch settle waits for finger-up before following at the live edge", () => {
  const atLiveEdge = {
    history: true,
    working: false,
    detached: true,
    fromBottom: 0,
    threshold: 48,
  };
  assertEquals(
    transcriptScrollSettleDecision({ ...atLiveEdge, touching: true }),
    "defer",
  );
  assertEquals(
    transcriptScrollSettleDecision({ ...atLiveEdge, touching: false }),
    "follow",
  );
  assertEquals(
    transcriptScrollSettleDecision({
      ...atLiveEdge,
      touching: false,
      fromBottom: 96,
    }),
    "settle",
  );
});

test("magnetic haptic uses hysteresis around the live edge", () => {
  assertEquals(magneticHapticTransition(false, 47, 48), {
    armed: true,
    fire: true,
  });
  assertEquals(magneticHapticTransition(true, 52, 48), {
    armed: true,
    fire: false,
  });
  assertEquals(magneticHapticTransition(true, 84, 48), {
    armed: false,
    fire: false,
  });
  assertEquals(magneticHapticTransition(false, 47, 48), {
    armed: true,
    fire: true,
  });
});

test("only a streaming page magnetizes at its bottom", () => {
  const page = {
    history: false,
    detached: true,
    touching: false,
    fromBottom: 36,
    threshold: 48,
  };
  assertEquals(
    shouldMagnetizeTranscript({ ...page, working: true }),
    true,
  );
  assertEquals(
    shouldMagnetizeTranscript({ ...page, working: false }),
    false,
  );
});

test("shifted reading anchor settles without a reader scroll", () => {
  // Newer content grew 240px while the session was closed (column-reverse).
  let offset = -600;
  let anchorTop = -120;
  let stableFrames = 0;
  let tries = 0;
  do {
    const target = transcriptRestoreTargetOffset({
      savedOffset: -600,
      currentOffset: offset,
      anchorTop,
      savedAnchorTop: 120,
    });
    anchorTop -= target - offset;
    offset = target;
    stableFrames = Math.abs(offset - target) < 0.5 ? stableFrames + 1 : 0;
    tries += 1;
  } while (shouldContinueTranscriptViewportRestore({ tries, stableFrames }));
  assertEquals(offset, -840);
  assertEquals(anchorTop, 120);
  assertEquals(tries, 30);
  assertEquals(transcriptViewportRestoreTimedOut({ tries, stableFrames }), false);
});

test("restore uses the saved offset until the anchor mounts", () => {
  assertEquals(transcriptRestoreTargetOffset({
    savedOffset: -600,
    currentOffset: 0,
    anchorTop: null,
    savedAnchorTop: 120,
  }), -600);
  // A shorter layout moves the mounted anchor in the opposite direction.
  assertEquals(transcriptRestoreTargetOffset({
    savedOffset: -600,
    currentOffset: -600,
    anchorTop: 320,
    savedAnchorTop: 120,
  }), -400);
});

test("live-edge viewport restore converges in a short window without waiting 30 frames", () => {
  assertEquals(
    shouldContinueTranscriptViewportRestore({ tries: 5, stableFrames: 3, liveEdge: true }),
    true,
  );
  assertEquals(
    shouldContinueTranscriptViewportRestore({ tries: 6, stableFrames: 3, liveEdge: true }),
    false,
  );
  assertEquals(
    transcriptViewportRestoreTimedOut({ tries: 480, stableFrames: 3, liveEdge: true }),
    false,
  );
});

test("visible scrollback polling stops when pagination has not arrived yet", () => {
  const ready = {
    managed: true,
    requested: false,
    fillActive: false,
    loadingOlder: false,
    reachedStart: false,
    beforeSeq: 6425,
  };
  assertEquals(isVisibleScrollbackBoundaryTerminal(ready), false);
  // Before /bootstrap hydrates pagination, beforeSeq is undefined (not null).
  // Treating undefined as non-terminal spun a ":none" rAF for 120 frames and
  // dropped the real cursor once pagination landed.
  assertEquals(
    isVisibleScrollbackBoundaryTerminal({
      managed: true,
      requested: false,
      fillActive: false,
      loadingOlder: undefined,
      reachedStart: undefined,
      beforeSeq: undefined,
    }),
    true,
  );
  assertEquals(
    isVisibleScrollbackBoundaryTerminal({ ...ready, beforeSeq: null }),
    true,
  );
  assertEquals(
    isVisibleScrollbackBoundaryTerminal({ ...ready, loadingOlder: true }),
    true,
  );
  assertEquals(
    isVisibleScrollbackBoundaryTerminal({ ...ready, reachedStart: true }),
    true,
  );
  assertEquals(
    isVisibleScrollbackBoundaryTerminal({ ...ready, fillActive: true }),
    true,
  );
  assertEquals(
    isVisibleScrollbackBoundaryTerminal({ ...ready, requested: true }),
    true,
  );
  assertEquals(
    isVisibleScrollbackBoundaryTerminal({ ...ready, managed: false }),
    true,
  );
});

test("detached viewport settles promptly only with a stable mounted anchor", () => {
  assertEquals(shouldContinueTranscriptViewportRestore({ tries: 4, stableFrames: 3, anchorFound: true }), false);
  assertEquals(shouldContinueTranscriptViewportRestore({ tries: 4, stableFrames: 2, anchorFound: true }), true);
  assertEquals(shouldContinueTranscriptViewportRestore({ tries: 40, stableFrames: 30, anchorFound: false }), true);
});

test("wheel fallback is armed only at the immovable oldest edge", () => {
  assertEquals(wheelHistoryPrefetch(true, 2270), false);
  assertEquals(wheelHistoryPrefetch(true, 2), true);
  assertEquals(wheelHistoryPrefetch(false, 0), false);
  assertEquals(wheelHistoryPrefetch(true, -1), true);
});

test("active off-screen history defers but near-boundary and settled history mounts", () => {
  assertEquals(deferHistoryPrepend(true, 1878, 800), true);
  assertEquals(deferHistoryPrepend(true, 200, 800), false);
  assertEquals(deferHistoryPrepend(false, 1878, 800), false);
});

test("message cursor holds follow off even inside the magnetic zone", () => {
  const input = { history: true, working: true, detached: true, touching: false, fromBottom: 20, threshold: 60 };
  assertEquals(transcriptScrollSettleDecision(input), "follow");
  assertEquals(transcriptScrollSettleDecision({ ...input, followHeldOff: true }), "settle");
});

test("missing anchor with no plausible loader settles after four frames", () => {
  const base = { anchorFound: false, anchorPending: false, stableFrames: 3, tries: 4 };
  assertEquals(shouldContinueTranscriptViewportRestore(base), false);
  assertEquals(shouldContinueTranscriptViewportRestore({ ...base, tries: 3 }), true);
  assertEquals(shouldContinueTranscriptViewportRestore({ ...base, stableFrames: 2 }), true);
  assertEquals(shouldContinueTranscriptViewportRestore({ ...base, anchorPending: true }), true);
  const expired = { ...base, elapsedMs: TRANSCRIPT_VIEWPORT_RESTORE_MAX_DURATION_MS, maxDurationMs: TRANSCRIPT_VIEWPORT_RESTORE_MAX_DURATION_MS };
  assertEquals(shouldContinueTranscriptViewportRestore({ ...expired, anchorPending: true }), false);
  assertEquals(transcriptViewportRestoreTimedOut(expired), false);
  assertEquals(transcriptViewportRestoreTimedOut({ ...expired, stableFrames: 2 }), true);
  assertEquals(transcriptViewportRestoreTimedOut({ ...expired, anchorPending: true }), true);
});

test("only hydration or a plausible active loader can make a missing anchor appear", () => {
  const base = { loading: false, itemsCount: 37, reachedStart: false, loadingOlder: false, backfilling: false, seekingOlderAnchor: false, anchorSeq: 20, oldestLoadedSeq: 30 };
  assertEquals(shouldWaitForMissingRestoreAnchor(base), false);
  assertEquals(shouldWaitForMissingRestoreAnchor({ ...base, loading: true }), true);
  assertEquals(shouldWaitForMissingRestoreAnchor({ ...base, itemsCount: 0 }), true);
  for (const loader of [{ loadingOlder: true }, { backfilling: true }, { seekingOlderAnchor: true }]) {
    assertEquals(shouldWaitForMissingRestoreAnchor({ ...base, ...loader }), true);
    assertEquals(shouldWaitForMissingRestoreAnchor({ ...base, ...loader, reachedStart: true }), false);
    assertEquals(shouldWaitForMissingRestoreAnchor({ ...base, ...loader, anchorSeq: 30 }), false);
  }
});
