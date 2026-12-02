import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import type { RenderItem } from "../derive";
import type { Envelope } from "../protocol";
import { useStoreSelector } from "../store";
import { shouldPaintTranscriptLifecycle } from "../transcriptLoadingPresentation";
import { columnReverseDistanceFromLatest } from "../transcriptScrollAnchor";
import { transcriptScrollTracker } from "../transcriptScrollTelemetry";
import {
  countVisibleTranscriptItems,
  scrollbackBoundaryRequestKey,
  shouldPrefetchVisibleScrollbackBoundary,
} from "../transcriptViewport";
import {
  VIEWPORT_BACKFILL_PAGE_LIMIT,
  VISIBLE_SCROLLBACK_SETTLE_FRAME_LIMIT,
} from "./TranscriptTailIndicators";
import {
  evaluateViewportBackfillFrame,
  runScrollbackFillLoop,
  type SessionPagingSnapshot,
} from "./transcriptHistoryHelpers";
import type { TranscriptSharedRefs } from "./useTranscriptSharedRefs";

type SessionPaging = SessionPagingSnapshot | undefined;

function useSessionPaging(sessionId: string): SessionPaging {
  return useStoreSelector((snapshot) => snapshot.pagination.get(sessionId));
}

function useVisibleScrollbackBoundary(args: {
  sessionId: string;
  itemsLength: number;
  paging: SessionPaging;
  pagingRef: React.RefObject<SessionPaging>;
  scrollbackLoading: boolean;
  refs: TranscriptSharedRefs;
  scrollbackBoundaryBootstrapKeyRef: React.MutableRefObject<string>;
  scrollbackBoundaryBootstrapRequestedRef: React.MutableRefObject<boolean>;
  scrollbackFillActiveRef: React.MutableRefObject<boolean>;
}): void {
  const {
    sessionId,
    itemsLength,
    paging,
    pagingRef,
    scrollbackLoading,
    refs,
    scrollbackBoundaryBootstrapKeyRef,
    scrollbackBoundaryBootstrapRequestedRef,
    scrollbackFillActiveRef,
  } = args;
  const {
    parentRef,
    managesScrollHistoryRef,
    viewportRestoreActiveRef,
    requestOlderPageRef,
    requestVisibleScrollbackBoundaryRef,
  } = refs;
  const visibleScrollbackBoundaryRafRef = useRef(0);
  requestVisibleScrollbackBoundaryRef.current = (): void => {
    if (visibleScrollbackBoundaryRafRef.current !== 0) return;
    const requestedKey = scrollbackBoundaryBootstrapKeyRef.current;
    let attempts = 0;
    const measure = (): void => {
      visibleScrollbackBoundaryRafRef.current = 0;
      if (requestedKey !== scrollbackBoundaryBootstrapKeyRef.current) return;
      const el = parentRef.current;
      const currentPaging = pagingRef.current;
      const boundary = el?.querySelector<HTMLElement>("[data-transcript-scrollback-fill]");
      if (el && currentPaging && boundary) {
        const viewportRect = el.getBoundingClientRect();
        const boundaryRect = boundary.getBoundingClientRect();
        if (
          shouldPrefetchVisibleScrollbackBoundary({
            managed: managesScrollHistoryRef.current,
            restoring: viewportRestoreActiveRef.current,
            requested: scrollbackBoundaryBootstrapRequestedRef.current,
            busy: scrollbackFillActiveRef.current || currentPaging.loadingOlder,
            reachedStart: currentPaging.reachedStart,
            beforeSeq: currentPaging.beforeSeq,
            viewportTop: viewportRect.top,
            viewportBottom: viewportRect.bottom,
            boundaryTop: boundaryRect.top,
            boundaryBottom: boundaryRect.bottom,
          })
        ) {
          scrollbackBoundaryBootstrapRequestedRef.current = true;
          requestOlderPageRef.current();
          return;
        }
      }
      const terminal =
        !managesScrollHistoryRef.current ||
        scrollbackBoundaryBootstrapRequestedRef.current ||
        scrollbackFillActiveRef.current ||
        currentPaging?.loadingOlder ||
        currentPaging?.reachedStart ||
        currentPaging?.beforeSeq === null;
      attempts += 1;
      if (!terminal && attempts < VISIBLE_SCROLLBACK_SETTLE_FRAME_LIMIT) {
        visibleScrollbackBoundaryRafRef.current = requestAnimationFrame(measure);
      }
    };
    visibleScrollbackBoundaryRafRef.current = requestAnimationFrame(measure);
  };
  useLayoutEffect(() => {
    // Bootstrap can receive pagination after the viewport restoration effect
    // has already settled. Re-measure on either side of that race. The request
    // guard is cursor-scoped: once a page advances beforeSeq, a newly visible
    // boundary may continue converging without waiting for a touch gesture.
    requestVisibleScrollbackBoundaryRef.current();
  }, [
    itemsLength,
    paging?.beforeSeq,
    paging?.loadingOlder,
    paging?.reachedStart,
    scrollbackLoading,
    sessionId,
  ]);
  useEffect(() => {
    return () => {
      if (visibleScrollbackBoundaryRafRef.current !== 0) {
        cancelAnimationFrame(visibleScrollbackBoundaryRafRef.current);
        visibleScrollbackBoundaryRafRef.current = 0;
      }
    };
  }, []);
}

export interface UseTranscriptHistoryPagingInput {
  sessionId: string;
  pageId: string | undefined;
  managesScrollHistory: boolean;
  desktopNavigation: boolean;
  items: RenderItem[];
  timeline: Envelope[];
  refs: TranscriptSharedRefs;
}

function createOlderPageRequester(args: {
  refs: TranscriptSharedRefs;
  pagingRef: React.RefObject<SessionPaging>;
  scrollbackFillRunRef: React.MutableRefObject<number>;
  scrollbackFillActiveRef: React.MutableRefObject<boolean>;
  scrollbackBoundaryBootstrapRequestedRef: React.MutableRefObject<boolean>;
  scrollbackRetryCountRef: React.MutableRefObject<number>;
  scrollbackRetryTimerRef: React.MutableRefObject<number | null>;
  setScrollbackFailed: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackFillHeight: React.Dispatch<React.SetStateAction<number>>;
}): () => void {
  const {
    refs,
    pagingRef,
    scrollbackFillRunRef,
    scrollbackFillActiveRef,
    scrollbackBoundaryBootstrapRequestedRef,
    scrollbackRetryCountRef,
    scrollbackRetryTimerRef,
    setScrollbackFailed,
    setScrollbackLoading,
    setScrollbackFillHeight,
  } = args;
  const { parentRef, managesScrollHistoryRef, sessionIdRef } = refs;
  return () => {
    const el = parentRef.current;
    if (!managesScrollHistoryRef.current || !el || scrollbackFillActiveRef.current) return;
    scrollbackBoundaryBootstrapRequestedRef.current = true;
    const run = ++scrollbackFillRunRef.current;
    scrollbackFillActiveRef.current = true;
    setScrollbackFailed(false);
    const targetHeight = Math.min(240, Math.max(144, el.clientHeight * 0.24));
    const idleBandHeight =
      el.querySelector<HTMLElement>("[data-transcript-scrollback-fill]")?.getBoundingClientRect()
        .height ?? 0;
    const baseScrollHeight = Math.max(0, el.scrollHeight - idleBandHeight);
    const baseRowCount = el.querySelectorAll<HTMLElement>("[data-key]").length;
    setScrollbackLoading(true);
    setScrollbackFillHeight(targetHeight);
    transcriptScrollTracker(el).onScrollback(sessionIdRef.current, "start", {
      beforeSeq: pagingRef.current?.beforeSeq ?? null,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      fromBottom: columnReverseDistanceFromLatest(el.scrollTop),
    });
    void runScrollbackFillLoop({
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
      scrollbackRetryTimerRef,
      setScrollbackFailed,
      setScrollbackLoading,
      setScrollbackFillHeight,
    });
  };
}

function useHistoryPagingSessionReset(args: {
  sessionId: string;
  refs: TranscriptSharedRefs;
  viewportBackfillCursorRef: React.MutableRefObject<number | null>;
  viewportBackfillSettlingRef: React.MutableRefObject<boolean>;
  viewportBackfillSettleTimerRef: React.MutableRefObject<number | null>;
  semanticRecoveryCursorRef: React.MutableRefObject<number | null>;
  scrollbackRetryCountRef: React.MutableRefObject<number>;
  scrollbackRetryTimerRef: React.MutableRefObject<number | null>;
  scrollbackFillRunRef: React.MutableRefObject<number>;
  scrollbackFillActiveRef: React.MutableRefObject<boolean>;
  setBackfillingViewport: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackFailed: React.Dispatch<React.SetStateAction<boolean>>;
  setScrollbackFillHeight: React.Dispatch<React.SetStateAction<number>>;
  setShowHistoryLoadingFill: React.Dispatch<React.SetStateAction<boolean>>;
}): void {
  const {
    sessionId,
    refs,
    viewportBackfillCursorRef,
    viewportBackfillSettlingRef,
    viewportBackfillSettleTimerRef,
    semanticRecoveryCursorRef,
    scrollbackRetryCountRef,
    scrollbackRetryTimerRef,
    scrollbackFillRunRef,
    scrollbackFillActiveRef,
    setBackfillingViewport,
    setScrollbackLoading,
    setScrollbackFailed,
    setScrollbackFillHeight,
    setShowHistoryLoadingFill,
  } = args;
  const {
    rowHeightsRef,
    viewportHeightRef,
    historyPrefetchArmedRef,
    viewportBackfillRafRef,
    viewportBackfillAllowanceRef,
    setViewportBackfillPaused,
    requestViewportBackfillRef,
  } = refs;
  useEffect(() => {
    rowHeightsRef.current.clear();
    setBackfillingViewport(false);
    setScrollbackLoading(false);
    setScrollbackFailed(false);
    setScrollbackFillHeight(0);
    setShowHistoryLoadingFill(false);
    setViewportBackfillPaused(false);
    viewportBackfillCursorRef.current = null;
    viewportBackfillSettlingRef.current = false;
    semanticRecoveryCursorRef.current = null;
    viewportBackfillAllowanceRef.current = VIEWPORT_BACKFILL_PAGE_LIMIT;
    viewportHeightRef.current = null;
    historyPrefetchArmedRef.current = true;
    scrollbackRetryCountRef.current = 0;
    scrollbackFillRunRef.current += 1;
    scrollbackFillActiveRef.current = false;
    requestViewportBackfillRef.current(false);
    return () => {
      scrollbackFillRunRef.current += 1;
      scrollbackFillActiveRef.current = false;
      if (scrollbackRetryTimerRef.current !== null) {
        globalThis.clearTimeout(scrollbackRetryTimerRef.current);
        scrollbackRetryTimerRef.current = null;
      }
      if (viewportBackfillSettleTimerRef.current !== null) {
        globalThis.clearTimeout(viewportBackfillSettleTimerRef.current);
        viewportBackfillSettleTimerRef.current = null;
      }
      viewportBackfillSettlingRef.current = false;
      if (viewportBackfillRafRef.current !== 0) {
        cancelAnimationFrame(viewportBackfillRafRef.current);
        viewportBackfillRafRef.current = 0;
      }
    };
  }, [sessionId]);
}

function useViewportBackfillObservers(args: {
  sessionId: string;
  managesScrollHistory: boolean;
  itemsLength: number;
  paging: SessionPaging;
  refs: TranscriptSharedRefs;
}): void {
  const { sessionId, managesScrollHistory, itemsLength, paging, refs } = args;
  const { parentRef, requestViewportBackfillRef } = refs;
  // Re-check after a page lands so a still-short viewport can spend the next
  // bounded allowance. Real overflow or reachedStart stops the chain.
  useLayoutEffect(() => {
    requestViewportBackfillRef.current(false);
  }, [itemsLength, paging?.beforeSeq, paging?.loadingOlder, paging?.reachedStart, sessionId]);
  // Large generated images and rich Markdown can initially reserve enough
  // height to stop viewport hydration, then shrink after decode/fallback or a
  // disclosure settles. Observing only the fixed-height scroll box misses that
  // change because its border box never resized. Watch the retained rows too,
  // and re-measure through the existing RAF-coalesced loader whenever their
  // actual layout changes. Filled/desktop/page-view guards remain centralized
  // in requestViewportBackfillRef, so streaming rows do not create extra loads.
  const needsViewportBackfillObserver =
    managesScrollHistory && Boolean(paging && !paging.reachedStart && paging.beforeSeq !== null);
  useEffect(() => {
    const el =
      needsViewportBackfillObserver && typeof ResizeObserver !== "undefined"
        ? parentRef.current
        : null;
    if (!el) return undefined;
    const observer = new ResizeObserver(() => requestViewportBackfillRef.current(false));
    for (const row of el.querySelectorAll<HTMLElement>("[data-key]")) observer.observe(row);
    return () => observer.disconnect();
  }, [itemsLength, needsViewportBackfillObserver, sessionId]);
}

export function useTranscriptHistoryPaging(input: UseTranscriptHistoryPagingInput) {
  const { sessionId, pageId, managesScrollHistory, desktopNavigation, items, timeline, refs } =
    input;
  const {
    managesScrollHistoryRef,
    viewportBackfillRafRef,
    viewportBackfillPaused,
    requestOlderPageRef,
    requestViewportBackfillRef,
  } = refs;
  const viewportBackfillSettleTimerRef = useRef<number | null>(null);
  const viewportBackfillSettlingRef = useRef(false);
  const viewportBackfillCursorRef = useRef<number | null>(null);
  const scrollbackRetryCountRef = useRef(0);
  const scrollbackRetryTimerRef = useRef<number | null>(null);
  const scrollbackFillActiveRef = useRef(false);
  const scrollbackFillRunRef = useRef(0);
  const scrollbackBoundaryBootstrapKeyRef = useRef("");
  const scrollbackBoundaryBootstrapRequestedRef = useRef(false);
  const paging = useSessionPaging(sessionId);
  const pagingRef = useRef(paging);
  pagingRef.current = paging;
  const scrollbackBoundaryBootstrapKey = scrollbackBoundaryRequestKey({
    sessionId,
    managed: managesScrollHistory,
    pageId: pageId ?? null,
    beforeSeq: paging?.beforeSeq ?? null,
  });
  if (scrollbackBoundaryBootstrapKeyRef.current !== scrollbackBoundaryBootstrapKey) {
    scrollbackBoundaryBootstrapKeyRef.current = scrollbackBoundaryBootstrapKey;
    scrollbackBoundaryBootstrapRequestedRef.current = false;
  }
  const visibleItemCount = countVisibleTranscriptItems(items, shouldPaintTranscriptLifecycle);
  const renderableItemCountRef = useRef(visibleItemCount);
  renderableItemCountRef.current = visibleItemCount;
  const timelineEventCountRef = useRef(timeline.length);
  timelineEventCountRef.current = timeline.length;
  const semanticRecoveryCursorRef = useRef<number | null>(null);
  const [backfillingViewport, setBackfillingViewport] = useState(false);
  const [scrollbackLoading, setScrollbackLoading] = useState(false);
  const [scrollbackFailed, setScrollbackFailed] = useState(false);
  const [scrollbackFillHeight, setScrollbackFillHeight] = useState(0);
  const [showHistoryLoadingFill, setShowHistoryLoadingFill] = useState(false);
  useEffect(() => {
    setShowHistoryLoadingFill(backfillingViewport);
  }, [backfillingViewport]);
  requestOlderPageRef.current = createOlderPageRequester({
    refs,
    pagingRef,
    scrollbackFillRunRef,
    scrollbackFillActiveRef,
    scrollbackBoundaryBootstrapRequestedRef,
    scrollbackRetryCountRef,
    scrollbackRetryTimerRef,
    setScrollbackFailed,
    setScrollbackLoading,
    setScrollbackFillHeight,
  });
  useHistoryPagingSessionReset({
    sessionId,
    refs,
    viewportBackfillCursorRef,
    viewportBackfillSettlingRef,
    viewportBackfillSettleTimerRef,
    semanticRecoveryCursorRef,
    scrollbackRetryCountRef,
    scrollbackRetryTimerRef,
    scrollbackFillRunRef,
    scrollbackFillActiveRef,
    setBackfillingViewport,
    setScrollbackLoading,
    setScrollbackFailed,
    setScrollbackFillHeight,
    setShowHistoryLoadingFill,
  });
  requestViewportBackfillRef.current = (fromResize: boolean): void => {
    if (!managesScrollHistoryRef.current) {
      setBackfillingViewport(false);
      return;
    }
    if (viewportBackfillRafRef.current !== 0) return;
    viewportBackfillRafRef.current = requestAnimationFrame(() => {
      viewportBackfillRafRef.current = 0;
      evaluateViewportBackfillFrame({
        sessionId,
        desktopNavigation,
        fromResize,
        paging,
        refs,
        renderableItemCountRef,
        timelineEventCountRef,
        semanticRecoveryCursorRef,
        viewportBackfillCursorRef,
        viewportBackfillSettlingRef,
        viewportBackfillSettleTimerRef,
        setBackfillingViewport,
        setScrollbackFailed,
      });
    });
  };
  useViewportBackfillObservers({
    sessionId,
    managesScrollHistory,
    itemsLength: items.length,
    paging,
    refs,
  });
  useVisibleScrollbackBoundary({
    sessionId,
    itemsLength: items.length,
    paging,
    pagingRef,
    scrollbackLoading,
    refs,
    scrollbackBoundaryBootstrapKeyRef,
    scrollbackBoundaryBootstrapRequestedRef,
    scrollbackFillActiveRef,
  });
  return {
    paging,
    pagingRef,
    visibleItemCount,
    backfillingViewport,
    viewportBackfillPaused,
    viewportBackfillSettlingRef,
    scrollbackLoading,
    scrollbackFailed,
    setScrollbackFailed,
    scrollbackFillHeight,
    showHistoryLoadingFill,
    scrollbackRetryCountRef,
    scrollbackFillRunRef,
    scrollbackFillActiveRef,
    scrollbackBoundaryBootstrapRequestedRef,
    setScrollbackLoading,
  };
}
