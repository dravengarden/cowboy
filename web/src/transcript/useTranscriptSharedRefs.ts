import { useRef, useState } from "react";
import { hasPendingSessionReveal } from "../sessionReveal";
import { getTranscriptViewport } from "../transcriptViewportStore";
import type { Envelope } from "../protocol";
import { releaseFollowedHistory } from "../store";
import {
  columnReverseDistanceFromLatest,
  createFreezeAnchor,
  scrollTranscriptToOldest,
  type FreezeAnchor,
} from "../transcriptScrollAnchor";
import { VIEWPORT_BACKFILL_PAGE_LIMIT } from "./TranscriptTailIndicators";

export interface TranscriptSharedRefsInput {
  sessionId: string;
  pageId: string | undefined;
  timeline: Envelope[];
  managesScrollHistory: boolean;
  seedHistoryWindow: boolean;
  magneticHaptics: boolean;
  restoreAnchorKey: string | null | undefined;
  onScrollableChange: ((scrollable: boolean) => void) | undefined;
}

function useTranscriptCoreRefs(input: TranscriptSharedRefsInput) {
  const {
    sessionId,
    pageId,
    timeline,
    managesScrollHistory,
    seedHistoryWindow,
    magneticHaptics,
    restoreAnchorKey,
    onScrollableChange,
  } = input;
  const parentRef = useRef<HTMLDivElement>(null);
  const [initialHistory] = useState(() => {
    if (!seedHistoryWindow) return null;
    const viewport = getTranscriptViewport(sessionId, "history");
    const windowed = (viewport?.following ?? true) &&
      !restoreAnchorKey && !hasPendingSessionReveal(sessionId) &&
      typeof ResizeObserver !== "undefined";
    return { sessionId, viewport, windowed };
  });
  const stick = useRef(true);
  const [followingLive, setFollowingLive] = useState(true);
  const [transcriptOverflowing, setTranscriptOverflowing] = useState(false);
  const freezeRef = useRef<FreezeAnchor>(createFreezeAnchor());
  const nativeScrollActiveRef = useRef(false);
  const viewportRestoreActiveRef = useRef(false);
  const [maskingViewportRestore, setMaskingViewportRestore] = useState(false);
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const pageIdRef = useRef(pageId);
  pageIdRef.current = pageId;
  const workingRef = useRef(false);
  const managesScrollHistoryRef = useRef(managesScrollHistory);
  managesScrollHistoryRef.current = managesScrollHistory;
  const magneticHapticsRef = useRef(magneticHaptics);
  magneticHapticsRef.current = magneticHaptics;
  const restoringProjectionMountRef = useRef(Boolean(restoreAnchorKey));
  const onScrollableChangeRef = useRef(onScrollableChange);
  onScrollableChangeRef.current = onScrollableChange;
  const lastScrollableRef = useRef<boolean | null>(null);
  const reportScrollableRef = useRef<(overflowing?: boolean) => void>(() => undefined);
  reportScrollableRef.current = (overflowing): void => {
    const el = parentRef.current;
    if (!el) return;
    const v = overflowing ?? el.scrollHeight > el.clientHeight + 1;
    if (v === lastScrollableRef.current) return;
    lastScrollableRef.current = v;
    setTranscriptOverflowing(v);
    onScrollableChangeRef.current?.(v);
  };
  const presentedTimelineRef = useRef(timeline);
  const latestTimelineRef = useRef(timeline);
  latestTimelineRef.current = timeline;
  return {
    parentRef,
    initialHistory,
    stick,
    followingLive,
    setFollowingLive,
    transcriptOverflowing,
    setTranscriptOverflowing,
    freezeRef,
    nativeScrollActiveRef,
    viewportRestoreActiveRef,
    maskingViewportRestore,
    setMaskingViewportRestore,
    sessionIdRef,
    pageIdRef,
    workingRef,
    managesScrollHistoryRef,
    magneticHapticsRef,
    restoringProjectionMountRef,
    onScrollableChangeRef,
    lastScrollableRef,
    reportScrollableRef,
    presentedTimelineRef,
    latestTimelineRef,
  };
}

function useTranscriptPagingAndRenderRefs() {
  const [renderPausedForScroll, setRenderPausedForScroll] = useState(false);
  const renderPausedRef = useRef(false);
  const drawerCatchupActiveRef = useRef(false);
  const [drawerCatchupStep, setDrawerCatchupStep] = useState(0);
  const startDrawerCatchupRef = useRef<() => void>(() => undefined);
  const rowHeightsRef = useRef<Map<string, number>>(new Map());
  const historyPrefetchArmedRef = useRef(true);
  const viewportHeightRef = useRef<number | null>(null);
  const viewportBackfillRafRef = useRef({ id: 0, fromResize: false });
  const visibleScrollbackBoundaryRafRef = useRef(0);
  const scrollbackBoundaryRef = useRef({ key: "", requested: false, rafKey: "" });
  const scrollbackRetryCountRef = useRef(0);
  const pagingRef = useRef<
    { beforeSeq: number | null; reachedStart: boolean; loadingOlder: boolean } | undefined
  >(undefined);
  const viewportBackfillAllowanceRef = useRef(VIEWPORT_BACKFILL_PAGE_LIMIT);
  const [viewportBackfillPaused, setViewportBackfillPaused] = useState(false);
  const requestOlderPageRef = useRef<() => void>(() => undefined);
  const requestVisibleScrollbackBoundaryRef = useRef<() => void>(() => undefined);
  const requestViewportBackfillRef = useRef<(fromResize: boolean) => void>(() => undefined);
  const pendingOldestRef = useRef<ScrollBehavior | null>(null);
  const expandRecycledRowsRef = useRef<(immediate: boolean) => void>(() => undefined);
  const prepareExplicitFollowRef = useRef<() => void>(() => undefined);
  const historyReleaseTimerRef = useRef<number | undefined>(undefined);
  return {
    renderPausedForScroll,
    setRenderPausedForScroll,
    renderPausedRef,
    drawerCatchupActiveRef,
    drawerCatchupStep,
    setDrawerCatchupStep,
    startDrawerCatchupRef,
    rowHeightsRef,
    historyPrefetchArmedRef,
    viewportHeightRef,
    viewportBackfillRafRef,
    visibleScrollbackBoundaryRafRef,
    scrollbackBoundaryRef,
    scrollbackRetryCountRef,
    pagingRef,
    viewportBackfillAllowanceRef,
    viewportBackfillPaused,
    setViewportBackfillPaused,
    requestOlderPageRef,
    requestVisibleScrollbackBoundaryRef,
    requestViewportBackfillRef,
    pendingOldestRef,
    expandRecycledRowsRef,
    prepareExplicitFollowRef,
    historyReleaseTimerRef,
  };
}

/** A recycled spacer only estimates the oldest offset. Defer the jump
 * until the layout effect sees the committed, fully expanded history. */
export function requestTranscriptOldest(refs: TranscriptSharedRefs, behavior: ScrollBehavior): void {
  refs.expandRecycledRowsRef.current(true);
  const el = refs.parentRef.current;
  if (!el) return;
  if (el.querySelector("[data-transcript-recycled-spacer]")) {
    refs.pendingOldestRef.current = behavior;
  } else {
    scrollTranscriptToOldest(el, behavior);
  }
}

export function useTranscriptSharedRefs(input: TranscriptSharedRefsInput) {
  const core = useTranscriptCoreRefs(input);
  const extra = useTranscriptPagingAndRenderRefs();
  const cancelHistoryRelease = (): void => {
    if (extra.historyReleaseTimerRef.current === undefined) return;
    globalThis.clearTimeout(extra.historyReleaseTimerRef.current);
    extra.historyReleaseTimerRef.current = undefined;
  };
  const scheduleHistoryRelease = (): void => {
    cancelHistoryRelease();
    if (!core.managesScrollHistoryRef.current) return;
    extra.historyReleaseTimerRef.current = globalThis.setTimeout(() => {
      extra.historyReleaseTimerRef.current = undefined;
      const el = core.parentRef.current;
      if (
        !core.stick.current ||
        core.nativeScrollActiveRef.current ||
        !el ||
        columnReverseDistanceFromLatest(el.scrollTop) > 1 ||
        el.scrollHeight <= el.clientHeight + 1
      ) {
        return;
      }
      releaseFollowedHistory(core.sessionIdRef.current);
    }, 750);
  };
  return {
    ...core,
    ...extra,
    cancelHistoryRelease,
    scheduleHistoryRelease,
  };
}

export type TranscriptSharedRefs = ReturnType<typeof useTranscriptSharedRefs>;
