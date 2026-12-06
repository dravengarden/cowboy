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
  type ScrollGeometry,
  type TranscriptScrollContext,
  type TranscriptScrollTrigger,
} from "../transcriptScrollTelemetry";
import { transcriptScrollSettleDecision } from "../transcriptViewport";
import { createTranscriptViewportCheckpoint } from "../transcriptViewportStore";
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

interface TranscriptScrollGeometry extends ScrollGeometry {
  fromBottom: number;
}

function magneticThreshold(clientHeight: number): number {
  return Math.min(72, Math.max(44, clientHeight * 0.08));
}

function scheduleNativeScrollSettle(args: {
  el: HTMLDivElement;
  refs: TranscriptSharedRefs;
  state: ScrollMutableState;
  tracker: ReturnType<typeof transcriptScrollTracker>;
  sCtx: () => TranscriptScrollContext;
  sGeom: () => TranscriptScrollGeometry;
  clearDirectManipWatchdog: () => void;
  captureAnchor: () => void;
  saveViewport: () => void;
  resumePresentedTimeline: () => void;
}): void {
  const {
    el,
    refs,
    state,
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
    const geom = sGeom();
    const settleDecision = transcriptScrollSettleDecision({
      history: managesScrollHistoryRef.current,
      working: workingRef.current,
      detached: !stick.current,
      touching: state.touching || state.pointerScrolling,
      fromBottom: geom.fromBottom,
      threshold: magneticThreshold(geom.clientHeight),
    });
    if (settleDecision === "defer") {
      state.nativeScrollSettleTimer = undefined;
      return;
    }
    if (settleDecision === "follow") {
      const was = stick.current;
      refs.prependJumpGuardRef.current = null;
      stick.current = true;
      setFollowingLive(true);
      setSticky(sessionIdRef.current, true);
      freezeRef.current.key = null;
      if (!was) tracker.onFollowChanged(true, "settle_magnetic", geom, sCtx());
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
    workingRef,
    managesScrollHistoryRef,
    renderPausedRef,
    setRenderPausedForScroll,
    setDrawerCatchupStep,
    cancelHistoryRelease,
  } = refs;
  const history = managesScrollHistoryRef.current;
  const checkpoint = createTranscriptViewportCheckpoint({
    sessionId: sessionIdRef.current,
    mode: history ? "history" : "page",
    pageId: history ? null : (refs.pageIdRef.current ?? null),
  });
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
  const tracker = transcriptScrollTracker(el);
  const sCtx = (): TranscriptScrollContext => ({
    sessionId: sessionIdRef.current,
    mode: managesScrollHistoryRef.current ? "history" : "page",
    working: workingRef.current,
    windowLive: false,
    itemsCount: 0,
  });
  let lastGeometry: TranscriptScrollGeometry = {
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    fromBottom: 0,
  };
  const sGeom = (): TranscriptScrollGeometry => {
    const scrollTop = el.scrollTop;
    lastGeometry = {
      scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      fromBottom: columnReverseDistanceFromLatest(scrollTop),
    };
    return lastGeometry;
  };
  const detach = (trigger: TranscriptScrollTrigger, geom?: TranscriptScrollGeometry): void => {
    state.directManipulationShouldFollow = false;
    cancelHistoryRelease();
    if (!stick.current) return;
    stick.current = false;
    if (
      trigger === "wheel" || trigger === "touch" ||
      (refs.initialHistory?.windowed && (trigger === "keyboard" || trigger === "desktop_nav"))
    ) refs.expandRecycledRowsRef.current(false);
    setFollowingLive(false);
    setSticky(sessionIdRef.current, false);
    tracker.onFollowChanged(false, trigger, geom ?? sGeom(), sCtx());
  };
  const captureAnchor = (): void => {
    captureFreezeAnchor(el, freezeRef.current);
  };
  const saveViewport = (): void => {
    checkpoint.save(el.scrollTop, stick.current, freezeRef.current);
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
  const markNativeScrollActive = (
    trigger: TranscriptScrollTrigger,
    geom?: TranscriptScrollGeometry,
  ): void => {
    cancelDriftRepin();
    if (viewportRestoreActiveRef.current) {
      viewportRestoreActiveRef.current = false;
      setMaskingViewportRestore(false);
    }
    cancelHistoryRelease();
    markTranscriptScrollActivity();
    nativeScrollActiveRef.current = true;
    renderPausedRef.current = true;
    tracker.onGestureActivity(trigger, geom ?? sGeom(), stick.current, true, sCtx());
    freezeRef.current.self = false;
    if (state.nativeScrollSettleTimer !== undefined) {
      globalThis.clearTimeout(state.nativeScrollSettleTimer);
    }
    scheduleNativeScrollSettle({
      el,
      refs,
      state,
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
    lastGeometry: () => refs.lastLayoutGeometryRef.current ?? lastGeometry,
    checkpoint,
    detach,
    captureAnchor,
    saveViewport,
    restoreAnchor,
    resumePresentedTimeline,
    markNativeScrollActive,
  };
}

export type ScrollCoreHelpers = ReturnType<typeof createScrollCoreHelpers>;
