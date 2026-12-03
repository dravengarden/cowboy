import { startTransition } from "react";
import { setSticky } from "../stickyStore";
import { markTranscriptScrollActivity } from "../transcriptRenderPacing";
import {
  captureFreezeAnchor,
  columnReverseDistanceFromLatest,
  pinTranscriptToLatest,
  restoreFreezeAnchor,
} from "../transcriptScrollAnchor";
import {
  trackAnchorRestore,
  transcriptScrollTracker,
  type TranscriptScrollContext,
  type TranscriptScrollTrigger,
} from "../transcriptScrollTelemetry";
import { transcriptScrollSettleDecision } from "../transcriptViewport";
import { saveTranscriptViewport } from "../transcriptViewportStore";
import type { TranscriptSharedRefs } from "./useTranscriptSharedRefs";

export interface ScrollMutableState {
  touching: boolean;
  pointerScrolling: boolean;
  magneticArmed: boolean;
  directManipulationCount: number;
  directManipulationShouldFollow: boolean;
  nativeScrollSettleTimer: number | undefined;
  directManipWatchdogTimer: number | undefined;
  driftRepinRaf: number;
  lastMousePoint: { x: number; y: number } | null;
}

function scheduleNativeScrollSettle(args: {
  el: HTMLDivElement;
  refs: TranscriptSharedRefs;
  state: ScrollMutableState;
  magneticThreshold: () => number;
  tracker: ReturnType<typeof transcriptScrollTracker>;
  sCtx: () => TranscriptScrollContext;
  sGeom: () => {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    fromBottom: number;
  };
  clearDirectManipWatchdog: () => void;
  captureAnchor: () => void;
  saveViewport: () => void;
  resumePresentedTimeline: () => void;
}): void {
  const {
    el,
    refs,
    state,
    magneticThreshold,
    tracker,
    sCtx,
    sGeom,
    clearDirectManipWatchdog,
    captureAnchor,
    saveViewport,
    resumePresentedTimeline,
  } = args;
  const {
    stick,
    setFollowingLive,
    freezeRef,
    nativeScrollActiveRef,
    sessionIdRef,
    workingRef,
    managesScrollHistoryRef,
    scheduleHistoryRelease,
  } = refs;
  state.nativeScrollSettleTimer = globalThis.setTimeout(() => {
    const fromBottom = columnReverseDistanceFromLatest(el.scrollTop);
    const settleDecision = transcriptScrollSettleDecision({
      history: managesScrollHistoryRef.current,
      working: workingRef.current,
      detached: !stick.current,
      touching: state.touching || state.pointerScrolling,
      fromBottom,
      threshold: magneticThreshold(),
    });
    if (settleDecision === "defer") {
      state.nativeScrollSettleTimer = undefined;
      return;
    }
    if (settleDecision === "follow") {
      const was = stick.current;
      stick.current = true;
      setFollowingLive(true);
      setSticky(sessionIdRef.current, true);
      freezeRef.current.key = null;
      if (!was) tracker.onFollowChanged(true, "settle_magnetic", sGeom(), sCtx());
      el.scrollTo({
        top: 0,
        behavior: globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
      saveViewport();
      scheduleHistoryRelease();
      state.nativeScrollSettleTimer = globalThis.setTimeout(() => {
        if (stick.current && columnReverseDistanceFromLatest(el.scrollTop) > 1) {
          pinTranscriptToLatest(el, freezeRef.current);
        }
        state.directManipulationCount = 0;
        clearDirectManipWatchdog();
        nativeScrollActiveRef.current = false;
        resumePresentedTimeline();
        tracker.onGestureSettled("follow", sGeom(), stick.current, false, sCtx());
        state.nativeScrollSettleTimer = undefined;
      }, 360);
      return;
    }
    if (!stick.current) captureAnchor();
    saveViewport();
    state.directManipulationCount = 0;
    clearDirectManipWatchdog();
    nativeScrollActiveRef.current = false;
    resumePresentedTimeline();
    tracker.onGestureSettled(
      "detached",
      sGeom(),
      stick.current,
      freezeRef.current.key !== null,
      sCtx(),
    );
    state.nativeScrollSettleTimer = undefined;
  }, 240);
}

export function createScrollCoreHelpers(
  el: HTMLDivElement,
  desktopNavigation: boolean,
  refs: TranscriptSharedRefs,
  state: ScrollMutableState,
) {
  const {
    stick,
    setFollowingLive,
    freezeRef,
    nativeScrollActiveRef,
    viewportRestoreActiveRef,
    setMaskingViewportRestore,
    sessionIdRef,
    pageIdRef,
    workingRef,
    managesScrollHistoryRef,
    renderPausedRef,
    setRenderPausedForScroll,
    setDrawerCatchupStep,
    cancelHistoryRelease,
  } = refs;
  const cancelDriftRepin = (): void => {
    if (state.driftRepinRaf !== 0) {
      cancelAnimationFrame(state.driftRepinRaf);
      state.driftRepinRaf = 0;
    }
  };
  const clearDirectManipWatchdog = (): void => {
    if (state.directManipWatchdogTimer !== undefined) {
      globalThis.clearTimeout(state.directManipWatchdogTimer);
      state.directManipWatchdogTimer = undefined;
    }
  };
  const magneticThreshold = (): number => Math.min(72, Math.max(44, el.clientHeight * 0.08));
  const tracker = transcriptScrollTracker(el);
  const sCtx = (): TranscriptScrollContext => ({
    sessionId: sessionIdRef.current,
    mode: managesScrollHistoryRef.current ? "history" : "page",
    working: workingRef.current,
    windowLive: false,
    itemsCount: 0,
  });
  const sGeom = () => ({
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    fromBottom: columnReverseDistanceFromLatest(el.scrollTop),
  });
  const detach = (trigger?: TranscriptScrollTrigger): void => {
    const was = stick.current;
    stick.current = false;
    state.directManipulationShouldFollow = false;
    setFollowingLive(false);
    setSticky(sessionIdRef.current, false);
    if (was && trigger) tracker.onFollowChanged(false, trigger, sGeom(), sCtx());
    cancelHistoryRelease();
  };
  const captureAnchor = (): void => {
    captureFreezeAnchor(el, freezeRef.current);
  };
  const saveViewport = (): void => {
    const mode = managesScrollHistoryRef.current ? "history" : "page";
    saveTranscriptViewport({
      sessionId: sessionIdRef.current,
      mode,
      pageId: mode === "page" ? (pageIdRef.current ?? null) : null,
      anchorAttr: freezeRef.current.attr,
      anchorKey: stick.current ? null : freezeRef.current.key,
      anchorOffset: freezeRef.current.top,
      scrollOffset: el.scrollTop,
      following: stick.current,
    });
  };
  const restoreAnchor = (): void => {
    const top0 = el.scrollTop;
    const hadKey = freezeRef.current.key !== null;
    restoreFreezeAnchor(el, freezeRef.current);
    trackAnchorRestore(el, "resize", hadKey, top0, sCtx());
  };
  const resumePresentedTimeline = (): void => {
    renderPausedRef.current = false;
    startTransition(() => {
      setRenderPausedForScroll(false);
      setDrawerCatchupStep((step) => step + 1);
    });
  };
  const markNativeScrollActive = (trigger: TranscriptScrollTrigger = "unknown"): void => {
    cancelDriftRepin();
    viewportRestoreActiveRef.current = false;
    setMaskingViewportRestore(false);
    cancelHistoryRelease();
    markTranscriptScrollActivity();
    nativeScrollActiveRef.current = true;
    renderPausedRef.current = true;
    tracker.onGestureActivity(trigger, sGeom(), stick.current, true, sCtx());
    freezeRef.current.self = false;
    if (state.nativeScrollSettleTimer !== undefined) {
      globalThis.clearTimeout(state.nativeScrollSettleTimer);
    }
    scheduleNativeScrollSettle({
      el,
      refs,
      state,
      magneticThreshold,
      tracker,
      sCtx,
      sGeom,
      clearDirectManipWatchdog,
      captureAnchor,
      saveViewport,
      resumePresentedTimeline,
    });
  };
  return {
    desktopNavigation,
    cancelDriftRepin,
    clearDirectManipWatchdog,
    magneticThreshold,
    tracker,
    sCtx,
    sGeom,
    detach,
    captureAnchor,
    saveViewport,
    restoreAnchor,
    resumePresentedTimeline,
    markNativeScrollActive,
  };
}

export type ScrollCoreHelpers = ReturnType<typeof createScrollCoreHelpers>;
