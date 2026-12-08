import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  applyScrollbackReplacement,
  autoScrollToggleAction,
  binarySearchRowNearY,
  columnReverseAwayDirection,
  columnReverseDistanceFromLatest,
  createFreezeAnchor,
  isTimelineHistoryPrepend,
  detectUncompensatedPrependJump,
  prependJumpCorrection,
  compensatedPrependScrollTop,
  pinTranscriptStoppingMomentum,
  pinTranscriptToLatest,
  shouldTriggerSessionNonce,
  unobscuredReadingMidY,
} from "./transcriptScrollAnchor.ts";
import { getSticky, resetSticky, setSticky, subscribeSticky } from "./stickyStore.ts";
import {
  getTranscriptViewport,
  resetTranscriptViewportStoreForTest,
  saveTranscriptViewport,
} from "./transcriptViewportStore.ts";
import { readTranscriptSource , readStoreSource } from "./appSource.test.ts";

test("unobscuredReadingMidY centers inside top and bottom insets", () => {
  assertEquals(unobscuredReadingMidY({ top: 0, bottom: 844, height: 844 }, 64, 240), 334);
  assertEquals(unobscuredReadingMidY({ top: 100, bottom: 200, height: 100 }, 60, 60), 150);
});

test("shouldTriggerSessionNonce ignores session switches and fires only on same-session increment", () => {
  const ref = { sessionId: "sess-a", nonce: 2 };
  // Switching to session B with nonce 0 must seed without firing.
  assertEquals(shouldTriggerSessionNonce(ref, "sess-b", 0), false);
  assertEquals(ref, { sessionId: "sess-b", nonce: 0 });
  // Same nonce on session B does not fire.
  assertEquals(shouldTriggerSessionNonce(ref, "sess-b", 0), false);
  // Real increment on session B fires.
  assertEquals(shouldTriggerSessionNonce(ref, "sess-b", 1), true);
  assertEquals(ref, { sessionId: "sess-b", nonce: 1 });
  // Switching back to session A (nonce 2) must NOT fire either.
  assertEquals(shouldTriggerSessionNonce(ref, "sess-a", 2), false);
  assertEquals(ref, { sessionId: "sess-a", nonce: 2 });
});

test("pinTranscriptToLatest only writes when drifted and flags anchor.self", () => {
  const anchor = createFreezeAnchor();
  let writes = 0;
  let value = 0;
  const el = {
    get scrollTop() {
      return value;
    },
    set scrollTop(v: number) {
      writes += 1;
      value = v;
    },
  } as unknown as HTMLElement;

  pinTranscriptToLatest(el, anchor);
  assertEquals(writes, 0);
  assertEquals(anchor.self, false);

  value = -120;
  pinTranscriptToLatest(el, anchor);
  assertEquals(writes, 1);
  assertEquals(value, 0);
  assertEquals(anchor.self, true);
});

test("columnReverseAwayDirection probes cleanly without leaving scrollTop shifted", () => {
  let scrollTop = 0;
  const negEngine = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(v: number) {
      scrollTop = v;
    },
    scrollHeight: 1200,
    clientHeight: 600,
    scrollBy({ top }: { top: number }) {
      scrollTop = Math.min(0, Math.max(-600, scrollTop + top));
    },
  } as unknown as HTMLElement;
  assertEquals(columnReverseAwayDirection(negEngine), -1);
  assertEquals(scrollTop, 0);

  scrollTop = 0;
  const posEngine = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(v: number) {
      scrollTop = v;
    },
    scrollHeight: 1200,
    clientHeight: 600,
    scrollBy({ top }: { top: number }) {
      scrollTop = Math.max(0, Math.min(600, scrollTop + top));
    },
  } as unknown as HTMLElement;
  assertEquals(columnReverseAwayDirection(posEngine), 1);
  assertEquals(scrollTop, 0);
});

test("applyScrollbackReplacement does not leak anchor.self when target equals current scrollTop", () => {
  const anchor = createFreezeAnchor();
  let scrollTop = -468;
  const el = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(v: number) {
      scrollTop = v;
    },
    scrollHeight: 1200,
    clientHeight: 600,
    querySelector: () => ({ getBoundingClientRect: () => ({ height: 132 }) }),
  } as unknown as HTMLElement;
  // currentFromTop = 1200 - 600 - 468 = 132; replacement returns 132 → delta 0 → no write, self stays false.
  const moved = applyScrollbackReplacement(el, anchor, () => 132);
  assertEquals(moved, false);
  assertEquals(anchor.self, false);
});

test("binarySearchRowNearY locates matching row in O(log n) for both column-reverse and top-down orders", () => {
  let reads = 0;
  const makeRow = (top: number, height: number, id: string) =>
    ({
      id,
      getBoundingClientRect: () => {
        reads += 1;
        return { top, bottom: top + height, height };
      },
    }) as unknown as HTMLElement;

  // 200 column-reverse rows: index 0 is bottom-most (largest top), index 199 is top-most.
  const revRows = Array.from({ length: 200 }, (_, i) => makeRow(10000 - i * 60, 50, `k${i}`));
  const foundRev = binarySearchRowNearY(revRows, { top: 0, bottom: 800 }, 400, true) as unknown as {
    id: string;
  } | null;
  assertEquals(foundRev?.id, "k160"); // 10000 - 160*60 = 400..450
  assertEquals(reads <= 12, true);

  reads = 0;
  const fwdRows = Array.from({ length: 200 }, (_, i) => makeRow(-5000 + i * 60, 50, `a${i}`));
  const foundFwd = binarySearchRowNearY(
    fwdRows,
    { top: 0, bottom: 800 },
    400,
    false,
  ) as unknown as { id: string } | null;
  assertEquals(foundFwd?.id, "a90"); // -5000 + 90*60 = 400..450
  assertEquals(reads <= 12, true);
});

test("transcriptViewportStore preserves anchorAttr for inherited ancestor items", () => {
  resetTranscriptViewportStoreForTest();
  saveTranscriptViewport({
    sessionId: "sess-anc",
    mode: "history",
    pageId: null,
    anchorAttr: "data-ancestor-item",
    anchorKey: "anc:1:parent:42",
    anchorOffset: 120,
    scrollOffset: -900,
    following: false,
  });
  const saved = getTranscriptViewport("sess-anc", "history");
  assertEquals(saved?.anchorAttr, "data-ancestor-item");
  assertEquals(saved?.anchorKey, "anc:1:parent:42");
  resetTranscriptViewportStoreForTest();
});

test("subscribeSticky notifies listeners on external auto-scroll pause", () => {
  const id = "sess-sticky-sync-test";
  resetSticky(id);
  let seen = 0;
  const unsub = subscribeSticky(() => {
    seen += 1;
  });
  try {
    assertEquals(getSticky(id), true);
    setSticky(id, false);
    assertEquals(getSticky(id), false);
    assertEquals(seen, 1);
    setSticky(id, false);
    assertEquals(seen, 1);
  } finally {
    unsub();
    resetSticky(id);
  }
});

test("Transcript scroll invariants protect Mobile and Desktop from scroll regressions", async () => {
  const src = await readTranscriptSource();
  assertEquals(src.includes("subscribeSticky(() => {"), true);
  assertEquals(src.includes("else setFollowingLive(fromBottom <= 1)"), false);
  assertEquals(src.includes("detached: !stick.current,"), true);
  assertEquals(src.includes('scrollPaddingBottom: bottomInset ?? "12px"'), true);
  assertEquals(src.includes("rowHeightsRef.current.clear();"), true);
  assertEquals(
    src.includes("shouldTriggerSessionNonce(lastNonceRef.current, sessionId, scrollNonce)"),
    true,
  );
  assertEquals(
    src.includes("shouldTriggerSessionNonce(lastTopNonceRef.current, sessionId, topNonce)"),
    true,
  );
});

test("columnReverseDistanceFromLatest clamps bottom rubber-band overscroll to 0", () => {
  assertEquals(columnReverseDistanceFromLatest(0), 0);
  assertEquals(columnReverseDistanceFromLatest(-120), 120);
  // Positive scrollTop on modern Blink/WebKit is bottom rubber-band overscroll.
  assertEquals(columnReverseDistanceFromLatest(2), 0);
  assertEquals(columnReverseDistanceFromLatest(9), 0);
  // Explicit legacy positive-away engine still computes distance positively.
  assertEquals(columnReverseDistanceFromLatest(48, 1), 48);
  assertEquals(columnReverseDistanceFromLatest(-5, 1), 0);
});

test("loadOlder coalesces concurrent calls and desktop wheel-up triggers scrollback when near top", async () => {
  const [storeSrc, transcriptSrc] = await Promise.all([
    readStoreSource(),
    readTranscriptSource(),
  ]);
  assertEquals(storeSrc.includes("inFlightLoadOlder"), true);
  assertEquals(
    storeSrc.includes("if (existing && existing.epoch === epoch) return existing.promise"),
    true,
  );
  assertEquals(
    /viewportBackfillCursorRef\.current !== null \|\|\s*currentPaging\.loadingOlder/.test(
      transcriptSrc,
    ),
    true,
  );
  const wheelStart = transcriptSrc.indexOf("const onWheel = (event: WheelEvent): void => {");
  const wheelEnd = transcriptSrc.indexOf(
    "const onPointerDown = (event: PointerEvent): void => {",
    wheelStart,
  );
  assertEquals(wheelStart > 0 && wheelEnd > wheelStart, true);
  const wheelBody = transcriptSrc.slice(wheelStart, wheelEnd);
  assertEquals(wheelBody.includes("requestOlderPageRef.current()"), true);
});

test("autoScrollToggleAction jumps to bottom when detached or drifted even if sticky is true", () => {
  assertEquals(
    autoScrollToggleAction({ projection: "history", sticky: false, fromBottom: 0 }),
    "follow_bottom",
  );
  assertEquals(
    autoScrollToggleAction({ projection: "history", sticky: false, fromBottom: 420 }),
    "follow_bottom",
  );
  // Drifted away from live edge while sticky is still true must jump to bottom, not detach.
  assertEquals(
    autoScrollToggleAction({ projection: "history", sticky: true, fromBottom: 24 }),
    "follow_bottom",
  );
  // Already pinned at the live bottom edge while sticky pauses auto-scroll.
  assertEquals(
    autoScrollToggleAction({ projection: "history", sticky: true, fromBottom: 0 }),
    "pause_follow",
  );
  assertEquals(
    autoScrollToggleAction({ projection: "history", sticky: true, fromBottom: 1 }),
    "pause_follow",
  );
  assertEquals(
    autoScrollToggleAction({ projection: "explore", sticky: true, fromBottom: 0 }),
    "explore_page_bottom",
  );
});

test("pinTranscriptStoppingMomentum briefly collapses overflowY to arrest iOS momentum only when drifted", () => {
  const anchor = createFreezeAnchor();
  const overflowWrites: string[] = [];
  let layoutFlushes = 0;
  let scrollToCalls = 0;
  let scrollTop = 0;
  let overflowY = "auto";
  const el = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(v: number) {
      scrollTop = v;
    },
    get offsetHeight() {
      layoutFlushes += 1;
      return 640;
    },
    style: {
      get overflowY() {
        return overflowY;
      },
      set overflowY(v: string) {
        overflowY = v;
        overflowWrites.push(v);
      },
    },
    scrollTo({ top }: { top: number }) {
      scrollToCalls += 1;
      scrollTop = top;
    },
  } as unknown as HTMLElement;

  // Already at live edge: no momentum kill, no leaked anchor.self.
  pinTranscriptStoppingMomentum(el, anchor);
  assertEquals(overflowWrites, []);
  assertEquals(layoutFlushes, 0);
  assertEquals(scrollToCalls, 0);
  assertEquals(anchor.self, false);

  // Scrolled up: briefly collapses overflowY with layout flush, restores it, and pins to 0.
  scrollTop = -640;
  pinTranscriptStoppingMomentum(el, anchor);
  assertEquals(overflowWrites, ["hidden", "auto"]);
  assertEquals(layoutFlushes, 1);
  assertEquals(scrollToCalls, 1);
  assertEquals(scrollTop, 0);
  assertEquals(overflowY, "auto");
  assertEquals(anchor.self, true);
});

test("mobile auto-scroll control commits on touch pointerup and cancels conflicting restore/drawer state", async () => {
  const [controlsSrc, transcriptSrc] = await Promise.all([
    readFile(new URL("./composer/ComposerSessionControls.tsx", import.meta.url), "utf8"),
    readTranscriptSource(),
  ]);
  assertEquals(controlsSrc.includes("const followTap = useReliableTouchTap<HTMLButtonElement>("), true);
  assertEquals(controlsSrc.includes("autoScrollToggleAction("), true);
  assertEquals(transcriptSrc.includes("refs.viewportRestoreActiveRef.current = false;"), true);
  assertEquals(transcriptSrc.includes("refs.prepareExplicitFollowRef.current();"), true);
  assertEquals(transcriptSrc.includes("state.directManipulationShouldFollow = false;"), true);
});

test("only an older prefix with unchanged tail qualifies as history prepend", () => {
  const previous = [{ seq: 3 }, { seq: 4 }];
  assertEquals(isTimelineHistoryPrepend(previous, [{ seq: 2 }, ...previous]), true);
  assertEquals(isTimelineHistoryPrepend(previous, [...previous, { seq: 5 }]), false);
  assertEquals(isTimelineHistoryPrepend(previous, [{ seq: 2 }, ...previous, { seq: 5 }]), false);
  assertEquals(isTimelineHistoryPrepend([], previous), false);
});

test("prepend compensation rejects swipes and clamps to both scroll conventions", () => {
  const jump = { addedHeight: 800, clientHeightDelta: 0, awayDirection: -1 as const };
  assertEquals(detectUncompensatedPrependJump({ ...jump, stepDelta: -800 }), true);
  assertEquals(detectUncompensatedPrependJump({ ...jump, stepDelta: -100 }), false);
  assertEquals(detectUncompensatedPrependJump({ ...jump, stepDelta: 800 }), false);
  assertEquals(detectUncompensatedPrependJump({ ...jump, stepDelta: -1500 }), false);
  assertEquals(detectUncompensatedPrependJump({ ...jump, stepDelta: -300, addedHeight: 150 }), false);
  const geom = { scrollHeight: 2400, clientHeight: 600, addedHeight: 800 };
  assertEquals(compensatedPrependScrollTop({ ...geom, currentScrollTop: -1200, awayDirection: -1 }), -400);
  assertEquals(compensatedPrependScrollTop({ ...geom, currentScrollTop: 1200, awayDirection: 1 }), 400);
  assertEquals(compensatedPrependScrollTop({ ...geom, currentScrollTop: -200, awayDirection: -1 }), 0);
});


test("history prepend recovers a synchronous jump or arms a one-shot async guard", async () => {
  const { checkLayoutPrepend } = await import("./transcript/useTranscriptSharedRefs");
  const { recoverAsyncPrepend } = await import("./transcript/transcriptScrollListeners");
  const el = { scrollTop: -1200, scrollHeight: 2800, clientHeight: 600 } as HTMLDivElement;
  const context = { sessionId: "s", mode: "history" as const, working: false, windowLive: false, itemsCount: 10 };
  const previous = [{ session_id: "s", seq: 3, kind: "turn_end" as const, stop_reason: "end_turn" }];
  const next = [{ ...previous[0]!, seq: 2 }, ...previous];
  const geometry = () => ({ scrollTop: el.scrollTop, scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight, fromBottom: -el.scrollTop });
  const refs: import("./transcript/useTranscriptSharedRefs").PrependJumpRefs = {
    parentRef: { current: el }, stick: { current: false }, viewportRestoreActiveRef: { current: false },
    freezeRef: { current: createFreezeAnchor() }, prependJumpGuardRef: { current: null },
    lastLayoutGeometryRef: { current: { scrollTop: -400, scrollHeight: 2000, clientHeight: 600 } },
  };
  checkLayoutPrepend(refs, previous, next, context);
  assertEquals(el.scrollTop, -400);
  assertEquals(refs.freezeRef.current.self, true);
  assertEquals(refs.prependJumpGuardRef.current, null);

  refs.freezeRef.current.self = false;
  refs.lastLayoutGeometryRef.current = { scrollTop: -400, scrollHeight: 2000, clientHeight: 600 };
  checkLayoutPrepend(refs, previous, next, context);
  assertEquals(refs.prependJumpGuardRef.current?.addedHeight, 800);
  const before = geometry();
  el.scrollTop = -500;
  const core = { sCtx: () => context, sGeom: geometry };
  assertEquals(recoverAsyncPrepend(el, refs, core, before, geometry()), false);
  const swipe = geometry();
  el.scrollTop = -1300;
  assertEquals(recoverAsyncPrepend(el, refs, core, swipe, geometry()), true);
  assertEquals(el.scrollTop, -500);
  assertEquals(refs.prependJumpGuardRef.current, null);
  assertEquals(refs.lastLayoutGeometryRef.current?.scrollTop, -500);
});

test("following and viewport restoration skip all prepend geometry reads", async () => {
  const { checkLayoutPrepend } = await import("./transcript/useTranscriptSharedRefs");
  const el = {
    get scrollTop() { throw new Error("unexpected scrollTop read"); },
    get scrollHeight() { throw new Error("unexpected scrollHeight read"); },
    get clientHeight() { throw new Error("unexpected clientHeight read"); },
  } as HTMLDivElement;
  for (const stick of [true, false]) {
    const refs: import("./transcript/useTranscriptSharedRefs").PrependJumpRefs = {
      parentRef: { current: el }, stick: { current: stick }, viewportRestoreActiveRef: { current: !stick },
      freezeRef: { current: createFreezeAnchor() },
      prependJumpGuardRef: { current: { addedHeight: 800, preScrollTop: -400, preClientHeight: 600, expiresAt: 1000 } },
      lastLayoutGeometryRef: { current: { scrollTop: -400, scrollHeight: 2000, clientHeight: 600 } },
    };
    checkLayoutPrepend(refs, [], [], { sessionId: "s", mode: "history", working: true, windowLive: true, itemsCount: 10 });
    assertEquals(refs.lastLayoutGeometryRef.current, null);
    assertEquals(refs.prependJumpGuardRef.current, null);
  }
});

test("sparse prepends preserve pending page guards and reverse a reset to latest", async () => {
  const { checkLayoutPrepend } = await import("./transcript/useTranscriptSharedRefs");
  const { recoverAsyncPrepend } = await import("./transcript/transcriptScrollListeners");
  const mutable = { scrollTop: -400, scrollHeight: 2000, clientHeight: 600 };
  const el = mutable as HTMLDivElement;
  const context = { sessionId: "s", mode: "history" as const, working: false, windowLive: false, itemsCount: 10 };
  const previous = [{ session_id: "s", seq: 3, kind: "turn_end" as const, stop_reason: "end_turn" }];
  const next = [{ ...previous[0]!, seq: 2 }, ...previous];
  const last = [{ ...previous[0]!, seq: 1 }, ...next];
  const geometry = () => ({ scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, fromBottom: -el.scrollTop });
  const refs: import("./transcript/useTranscriptSharedRefs").PrependJumpRefs = {
    parentRef: { current: el }, stick: { current: false }, viewportRestoreActiveRef: { current: false },
    freezeRef: { current: createFreezeAnchor() }, prependJumpGuardRef: { current: null },
    lastLayoutGeometryRef: { current: geometry() },
  };
  mutable.scrollHeight += 50;
  checkLayoutPrepend(refs, previous, next, context);
  mutable.scrollHeight += 100;
  checkLayoutPrepend(refs, next, last, context);
  assertEquals(refs.prependJumpGuardRef.current?.addedHeight, 150);
  const core = { sCtx: () => context, sGeom: geometry };
  const before = geometry();
  el.scrollTop -= 100;
  assertEquals(recoverAsyncPrepend(el, refs, core, before, geometry()), true);
  assertEquals(el.scrollTop, -400);
  assertEquals(refs.prependJumpGuardRef.current?.addedHeight, 50);
  const afterFirst = geometry();
  el.scrollTop -= 50;
  assertEquals(recoverAsyncPrepend(el, refs, core, afterFirst, geometry()), true);
  assertEquals(el.scrollTop, -400);
  assertEquals(refs.prependJumpGuardRef.current, null);

  refs.freezeRef.current.self = false;
  el.scrollTop = 0;
  mutable.scrollHeight += 75;
  checkLayoutPrepend(refs, previous, next, context);
  assertEquals(el.scrollTop, -400);
  assertEquals(refs.prependJumpGuardRef.current, null);
});

test("sparse prepend correction rejects nearby wheel steps and handles both scroll conventions", () => {
  assertEquals(prependJumpCorrection(-400, -520, 100, 0), null);
  assertEquals(prependJumpCorrection(-400, -500, 100, 0), -400);
  assertEquals(prependJumpCorrection(400, 500, 100, 0), 400);
  assertEquals(prependJumpCorrection(-40, 0, 50, 0, true), -40);
  assertEquals(prependJumpCorrection(-40, 0, 50, 0), null);
});
