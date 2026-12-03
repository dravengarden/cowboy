import type React from "react";
import { loadOlder, loadPreviousQuestionPage } from "../store";
import {
  applyScrollbackReplacement,
  columnReverseDistanceFromLatest,
} from "../transcriptScrollAnchor";
import {
  trackAnchorRestore,
  transcriptScrollTracker,
  waitForScrollbackMount,
} from "../transcriptScrollTelemetry";
import {
  columnReverseVisualFirstRowIndex,
  scrollbackFillRemaining,
  scrollbackReplacementFromTop,
  shouldAllowTranscriptViewportBackfill,
  shouldBackfillTranscriptViewport,
  shouldContinueScrollbackFill,
  shouldRecoverUnrenderableHistory,
  visibleTranscriptTopGap,
} from "../transcriptViewport";
import {
  SCROLLBACK_FILL_MINIMUM_ROWS,
  SCROLLBACK_FILL_PAGE_LIMIT,
  SCROLLBACK_FILL_SETTLE_MS,
  SCROLLBACK_IDLE_BOUNDARY_HEIGHT,
  VIEWPORT_BACKFILL_SETTLE_MS,
} from "./TranscriptTailIndicators";
import type { TranscriptSharedRefs } from "./useTranscriptSharedRefs";

export interface SessionPagingSnapshot {
  beforeSeq: number | null;
  reachedStart: boolean;
  loadingOlder: boolean;
}

type SessionPaging = SessionPagingSnapshot | undefined;

export interface ScrollbackRunArgs {
  el: HTMLDivElement;
  run: number;
  targetHeight: number;
  baseScrollHeight: number;
  baseRowCount: number;
  refs: TranscriptSharedRefs;
  pagingRef: React.RefObject<SessionPaging>;
  scrollbackFillRunRef: React.MutableRefObject<number>;
  scrollbackFillActiveRef: React.MutableRefObject<boolean>;
  scrollbackRetryCountRef: React.MutableRefObject<number>;
  scrollbackRetryTimerRef: React.MutableRefObject<number | null>;
  setScrollbackFailed: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackFillHeight: React.Dispatch<React.SetStateAction<number>>;
}

function handleScrollbackNoProgress(args: ScrollbackRunArgs): void {
  const {
    el,
    refs,
    pagingRef,
    scrollbackRetryCountRef,
    scrollbackRetryTimerRef,
    setScrollbackFailed,
  } = args;
  const { parentRef, sessionIdRef, requestOlderPageRef } = refs;
  const currentPaging = pagingRef.current;
  if (
    currentPaging &&
    !currentPaging.reachedStart &&
    currentPaging.beforeSeq !== null &&
    scrollbackRetryCountRef.current < 1
  ) {
    scrollbackRetryCountRef.current += 1;
    scrollbackRetryTimerRef.current = globalThis.setTimeout(() => {
      scrollbackRetryTimerRef.current = null;
      const currentEl = parentRef.current;
      if (!currentEl) return;
      const fromBottom = columnReverseDistanceFromLatest(currentEl.scrollTop);
      const fromTop = currentEl.scrollHeight - currentEl.clientHeight - fromBottom;
      if (fromTop <= currentEl.clientHeight * 3) {
        requestOlderPageRef.current();
      }
    }, 700);
  } else if (currentPaging && !currentPaging.reachedStart) {
    setScrollbackFailed(true);
    transcriptScrollTracker(el).onScrollback(sessionIdRef.current, "failed", {
      beforeSeq: currentPaging.beforeSeq,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      fromBottom: columnReverseDistanceFromLatest(el.scrollTop),
    });
  }
}

export async function runScrollbackFillLoop(args: ScrollbackRunArgs): Promise<void> {
  const {
    el,
    run,
    targetHeight,
    baseScrollHeight,
    baseRowCount,
    refs,
    pagingRef,
    scrollbackFillRunRef,
    scrollbackFillActiveRef,
    scrollbackRetryCountRef,
    setScrollbackLoading,
    setScrollbackFillHeight,
  } = args;
  const {
    parentRef,
    sessionIdRef,
    managesScrollHistoryRef,
    workingRef,
    nativeScrollActiveRef,
    stick,
    freezeRef,
  } = refs;
  let mountedContent = false;
  try {
    // Give React/WebKit one paint with the promoted boundary before the
    // first network request can resolve and prepend rows.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (scrollbackFillRunRef.current !== run) return;
    for (let page = 0; page < SCROLLBACK_FILL_PAGE_LIMIT; page += 1) {
      const previousBandHeight =
        el.querySelector<HTMLElement>("[data-transcript-scrollback-fill]")?.getBoundingClientRect()
          .height ?? 0;
      const previousRowCount = el.querySelectorAll<HTMLElement>("[data-key]").length;
      const previousContentHeight = Math.max(0, el.scrollHeight - previousBandHeight);
      const progressed = await loadOlder(sessionIdRef.current);
      if (!progressed) {
        handleScrollbackNoProgress(args);
        break;
      }
      scrollbackRetryCountRef.current = 0;
      // The store publishes as soon as HTTP completes, but iPhone render
      // pacing can defer the corresponding React rows for several frames.
      // Measure only after a real row or content-height change reaches DOM;
      // otherwise the fetched page is mistaken for zero replacement.
      await waitForScrollbackMount(
        el,
        previousRowCount,
        previousContentHeight,
        () => scrollbackFillRunRef.current === run,
      );
      const mountedRowCount = el.querySelectorAll<HTMLElement>("[data-key]").length;
      const mountedBandHeight =
        el.querySelector<HTMLElement>("[data-transcript-scrollback-fill]")?.getBoundingClientRect()
          .height ?? 0;
      const mountedContentHeight = Math.max(0, el.scrollHeight - mountedBandHeight);
      mountedContent =
        mountedContent ||
        mountedRowCount > previousRowCount ||
        mountedContentHeight > previousContentHeight + 1;
      await new Promise<void>((resolve) => {
        globalThis.setTimeout(
          () => requestAnimationFrame(() => resolve()),
          SCROLLBACK_FILL_SETTLE_MS,
        );
      });
      if (scrollbackFillRunRef.current !== run) return;
      const bandHeight =
        el.querySelector<HTMLElement>("[data-transcript-scrollback-fill]")?.getBoundingClientRect()
          .height ?? 0;
      const remaining = scrollbackFillRemaining({
        targetHeight,
        baseScrollHeight,
        currentScrollHeight: el.scrollHeight,
        skeletonHeight: bandHeight,
      });
      // Real rows consume the visible placeholder from its lower edge. A
      // remaining cursor keeps the next quiet skeleton group at page head.
      setScrollbackFillHeight(Math.max(SCROLLBACK_IDLE_BOUNDARY_HEIGHT, remaining));
      const currentPaging = pagingRef.current;
      const loadedRows = Math.max(
        0,
        el.querySelectorAll<HTMLElement>("[data-key]").length - baseRowCount,
      );
      const fromBottom = columnReverseDistanceFromLatest(el.scrollTop);
      const fromTop = el.scrollHeight - el.clientHeight - fromBottom;
      if (
        !currentPaging ||
        !shouldContinueScrollbackFill({
          remaining,
          loadedRows,
          minimumRows: SCROLLBACK_FILL_MINIMUM_ROWS,
          fromTop,
          viewportHeight: el.clientHeight,
          reachedStart: currentPaging.reachedStart,
          // `loadOlder` has completed canonically; React may not have
          // published that synchronous store update into this ref yet.
          // Treating its stale `loadingOlder` bit as authoritative would
          // stop sparse-page filling after the first request.
          loadingOlder: false,
          beforeSeq: currentPaging.beforeSeq,
        })
      )
        break;
    }
  } finally {
    if (scrollbackFillRunRef.current === run) {
      scrollbackFillActiveRef.current = false;
      setScrollbackLoading(false);
      setScrollbackFillHeight(SCROLLBACK_IDLE_BOUNDARY_HEIGHT);
      // State above changes the active placeholder into the quiet boundary
      // for the *next* page. Wait until that exact geometry is painted,
      // then move only a reader who is still inside the boundary past it.
      // This is the missing replacement hand-off: fetched rows take the
      // old skeleton's place while the next skeleton remains just above.
      if (mountedContent) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (
              scrollbackFillRunRef.current !== run ||
              nativeScrollActiveRef.current ||
              stick.current ||
              !parentRef.current
            )
              return;
            const sc = parentRef.current,
              top0 = sc.scrollTop;
            applyScrollbackReplacement(sc, freezeRef.current, scrollbackReplacementFromTop);
            trackAnchorRestore(sc, "scrollback_replace", freezeRef.current.key !== null, top0, {
              sessionId: sessionIdRef.current,
              mode: managesScrollHistoryRef.current ? "history" : "page",
              working: workingRef.current,
              windowLive: false,
              itemsCount: 0,
            });
          }),
        );
      }
    }
  }
}

export interface ViewportBackfillFrameArgs {
  desktopNavigation: boolean;
  fromResize: boolean;
  refs: TranscriptSharedRefs;
  renderableItemCountRef: React.RefObject<number>;
  timelineEventCountRef: React.RefObject<number>;
  semanticRecoveryCursorRef: React.MutableRefObject<number | null>;
  viewportBackfillCursorRef: React.MutableRefObject<number | null>;
  viewportBackfillSettlingRef: React.MutableRefObject<boolean>;
  viewportBackfillSettleTimerRef: React.MutableRefObject<number | null>;
  setBackfillingViewport: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackFailed: React.Dispatch<React.SetStateAction<boolean>>;
}

function triggerViewportBackfillLoad(
  args: ViewportBackfillFrameArgs,
  currentSessionId: string,
  requestedCursor: number | null,
): void {
  const {
    refs,
    viewportBackfillCursorRef,
    viewportBackfillSettlingRef,
    viewportBackfillSettleTimerRef,
  } = args;
  const { sessionIdRef, viewportBackfillAllowanceRef, requestViewportBackfillRef } = refs;
  viewportBackfillAllowanceRef.current -= 1;
  viewportBackfillSettlingRef.current = true;
  viewportBackfillCursorRef.current = requestedCursor;
  void loadOlder(currentSessionId).finally(() => {
    if (
      sessionIdRef.current === currentSessionId &&
      viewportBackfillCursorRef.current === requestedCursor
    ) {
      viewportBackfillCursorRef.current = null;
      if (viewportBackfillSettleTimerRef.current !== null) {
        globalThis.clearTimeout(viewportBackfillSettleTimerRef.current);
      }
      viewportBackfillSettleTimerRef.current = globalThis.setTimeout(() => {
        viewportBackfillSettleTimerRef.current = null;
        viewportBackfillSettlingRef.current = false;
        requestViewportBackfillRef.current(false);
      }, VIEWPORT_BACKFILL_SETTLE_MS);
    }
  });
}

export function evaluateViewportBackfillFrame(args: ViewportBackfillFrameArgs): void {
  const {
    desktopNavigation,
    fromResize,
    refs,
    renderableItemCountRef,
    timelineEventCountRef,
    semanticRecoveryCursorRef,
    viewportBackfillCursorRef,
    viewportBackfillSettlingRef,
    setBackfillingViewport,
    setScrollbackFailed,
  } = args;
  const {
    parentRef,
    sessionIdRef,
    pagingRef,
    managesScrollHistoryRef,
    stick,
    viewportRestoreActiveRef,
    viewportHeightRef,
    viewportBackfillAllowanceRef,
    setViewportBackfillPaused,
    requestViewportBackfillRef,
  } = refs;
  const el = parentRef.current;
  const currentPaging = pagingRef.current;
  const currentSessionId = sessionIdRef.current;
  if (!el || !currentPaging) {
    setBackfillingViewport(false);
    return;
  }
  // A bounded tail can consist entirely of output deltas whose original
  // tool_call is much older. Walking 64 raw rows at a time is both slow and
  // incapable of producing UI until that parent finally arrives. Jump to
  // the indexed previous question page instead; the server bounds it at
  // TurnEnd, so background terminal output cannot make this recovery
  // response grow forever.
  if (
    shouldRecoverUnrenderableHistory({
      managed: managesScrollHistoryRef.current,
      itemCount: renderableItemCountRef.current,
      timelineEventCount: timelineEventCountRef.current,
      reachedStart: currentPaging.reachedStart,
      loadingOlder: currentPaging.loadingOlder,
      beforeSeq: currentPaging.beforeSeq,
    })
  ) {
    const cursor = currentPaging.beforeSeq;
    if (semanticRecoveryCursorRef.current === cursor) {
      setBackfillingViewport(false);
      return;
    }
    semanticRecoveryCursorRef.current = cursor;
    setBackfillingViewport(true);
    void loadPreviousQuestionPage(currentSessionId)
      .then((progressed) => {
        if (!progressed && sessionIdRef.current === currentSessionId) setScrollbackFailed(true);
      })
      .finally(() => {
        requestViewportBackfillRef.current(false);
      });
    return;
  }
  const automaticBackfillAllowed = shouldAllowTranscriptViewportBackfill({
    following: stick.current,
    restoring: viewportRestoreActiveRef.current,
  });
  if (
    !automaticBackfillAllowed ||
    currentPaging.reachedStart ||
    currentPaging.beforeSeq === null ||
    // The live window owns this space and can replace it with local rows.
    // Re-measure after those rows mount before requesting a network page.
    el.querySelector("[data-transcript-recycled-spacer]") !== null ||
    (desktopNavigation && fromResize)
  ) {
    setBackfillingViewport(false);
    setViewportBackfillPaused(false);
    return;
  }
  if (viewportHeightRef.current === null) {
    viewportHeightRef.current = el.clientHeight;
  }
  const loadingFill = el.querySelector<HTMLElement>("[data-transcript-loading-fill]");
  const loadingFillHeight = loadingFill?.getBoundingClientRect().height ?? null;
  const contentRows = el.querySelectorAll<HTMLElement>("[data-key]");
  const visualFirstRowIndex = columnReverseVisualFirstRowIndex(contentRows.length);
  const firstContent = visualFirstRowIndex === null ? null : contentRows.item(visualFirstRowIndex);
  const visibleTopGap = visibleTranscriptTopGap({
    viewportTop: el.getBoundingClientRect().top,
    paddingTop: Number.parseFloat(globalThis.getComputedStyle(el).paddingTop) || 0,
    firstContentTop: firstContent?.getBoundingClientRect().top ?? null,
  });
  const hasVisibleGap = shouldBackfillTranscriptViewport({
    managed: managesScrollHistoryRef.current,
    allowed: automaticBackfillAllowed,
    desktop: desktopNavigation,
    fromResize,
    reachedStart: currentPaging.reachedStart,
    loadingOlder: false,
    beforeSeq: currentPaging.beforeSeq,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    loadingFillHeight,
    visibleTopGap,
  });
  const needsOlderPage = shouldBackfillTranscriptViewport({
    managed: managesScrollHistoryRef.current,
    allowed:
      automaticBackfillAllowed &&
      viewportBackfillAllowanceRef.current > 0 &&
      !viewportBackfillSettlingRef.current,
    desktop: desktopNavigation,
    fromResize,
    reachedStart: currentPaging.reachedStart,
    loadingOlder: currentPaging.loadingOlder,
    beforeSeq: currentPaging.beforeSeq,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    loadingFillHeight,
    visibleTopGap,
  });
  const requestOwned =
    viewportBackfillCursorRef.current !== null ||
    currentPaging.loadingOlder ||
    viewportBackfillSettlingRef.current;
  setBackfillingViewport(hasVisibleGap);
  setViewportBackfillPaused(
    hasVisibleGap && !requestOwned && viewportBackfillAllowanceRef.current <= 0,
  );
  if (needsOlderPage && currentPaging.beforeSeq !== viewportBackfillCursorRef.current) {
    triggerViewportBackfillLoad(args, currentSessionId, currentPaging.beforeSeq);
  }
}
