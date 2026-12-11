// Functional Lab probes for the observed restore/gesture cohorts. The scroller
// has real browser geometry; only the clocks are controlled so frame scheduling
// on a busy host cannot decide the invariant.
import { createElement, startTransition, Suspense, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { createFreezeAnchor } from "../transcriptScrollAnchor";
import { getTranscriptViewport, type TranscriptViewport } from "../transcriptViewportStore";
import { flushUiTelemetry, isUiTelemetryBusy } from "../uiTelemetry";
import { createScrollCoreHelpers, type ScrollMutableState } from "./transcriptScrollCore";
import { startViewportRestoreLoop } from "./useTranscriptAnchorEffects";
import { createNativeScrollOwnershipRef, useDetachedExpansion } from "./transcriptDetachedExpansion";
import type { TranscriptSharedRefs } from "./useTranscriptSharedRefs";

const ref = <T>(current: T) => ({ current });
const noop = () => undefined;

export async function runTranscriptExpansionHandoffBrowserConformance(): Promise<string[]> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const owner = createNativeScrollOwnershipRef();
  let request: (rows: number | null, automatic?: boolean) => void = noop;
  let commits = 0;
  let suspended = false;
  let blockExpansion = true;
  let release: () => void = noop;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  function Rows({ count }: { count: number }) {
    if (count === 28 && blockExpansion) {
      suspended = true;
      throw ready;
    }
    return createElement(
      "div", null, Array.from({ length: count }, (_, i) =>
        createElement("div", { key: i, "data-fixture-row": i }, "Fixture transcript row"),
      ),
    );
  }
  function Window() {
    const [rows, setRows] = useDetachedExpansion(owner);
    request = setRows;
    useLayoutEffect(() => { commits += 1; });
    return createElement(Rows, { count: rows ?? 20 });
  }
  const count = () => container.querySelectorAll("[data-fixture-row]").length;
  const waitFor = async (predicate: () => boolean, label: string) => {
    for (let i = 0; i < 200; i++) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out: ${label}`);
  };
  const nextFrame = () => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
  try {
    flushSync(() => root.render(createElement(Suspense, { fallback: null }, createElement(Window))));
    if (count() !== 20) throw new Error("Missing initial recycled window");
    // Let an automatic expansion begin rendering but not commit. A new wheel
    // acquires ownership before the suspended render can land in the DOM.
    startTransition(() => request(28, true));
    await waitFor(() => suspended, "queued automatic expansion");
    const beforeCommit = commits;
    owner.current = true;
    blockExpansion = false;
    release();
    await waitFor(() => commits > beforeCommit, "expansion render settled");
    if (count() !== 20) throw new Error(`Queued expansion committed during native scrolling: ${count()} rows`);
    owner.current = false;
    await nextFrame();
    if (count() !== 20) throw new Error("A discarded expansion replayed on settle");
    flushSync(() => request(28, true));
    if (count() !== 28) throw new Error("A fresh idle batch did not resume");
    flushSync(() => request(36, true));
    if (count() !== 36) throw new Error("A second idle batch did not commit");
    const beforeInput = commits;
    owner.current = true;
    for (let i = 0; i < 100; i++) owner.current = true;
    await nextFrame();
    if (commits !== beforeInput) throw new Error("Reader input rendered a window with no pending expansion");
    flushSync(() => request(44, true));
    if (count() !== 36) throw new Error("Automatic expansion ignored reader ownership");
    flushSync(() => request(44));
    if (count() !== 44) throw new Error("Explicit expansion was blocked by automatic ownership guard");
    return ["A queued automatic expansion cannot commit after reader ownership; fresh idle batches and explicit expansion remain available"];
  } finally {
    flushSync(() => root.unmount());
    container.remove();
  }
}

function realScroller() {
  const el = document.createElement("div");
  el.style.cssText =
    "position:fixed;top:0;left:0;width:320px;height:180px;display:flex;flex-direction:column-reverse;overflow:auto";
  const appendRow = () => {
    const row = document.createElement("div");
    row.dataset.key = String(100 - el.children.length);
    row.style.cssText = "flex:none;height:80px";
    row.textContent = "Fixture transcript row";
    el.append(row);
  };
  for (let i = 0; i < 8; i++) appendRow();
  document.body.append(el);
  return { el, appendRow };
}

function controlledClocks() {
  const original = {
    now: Object.getOwnPropertyDescriptor(performance, "now"),
    raf: globalThis.requestAnimationFrame,
    cancel: globalThis.cancelAnimationFrame,
    timeout: globalThis.setTimeout,
    clear: globalThis.clearTimeout,
  };
  let now = 0;
  let next = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, { at: number; run: () => void }>();
  Object.defineProperty(performance, "now", { configurable: true, value: () => now });
  globalThis.requestAnimationFrame = (run) => {
    frames.set(++next, run);
    return next;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  globalThis.setTimeout = ((run: () => void, delay = 0) => {
    timers.set(++next, { at: now + delay, run });
    return next;
  }) as typeof globalThis.setTimeout;
  globalThis.clearTimeout = ((id: number) => {
    timers.delete(id);
  }) as typeof globalThis.clearTimeout;
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const timer = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!timer || timer[1].at > end) break;
      timers.delete(timer[0]);
      now = timer[1].at;
      timer[1].run();
    }
    now = end;
  };
  return {
    advance,
    frame(ms: number) {
      advance(ms);
      const pending = [...frames.values()];
      frames.clear();
      for (const run of pending) run(now);
    },
    pending: () => frames.size + timers.size,
    close() {
      if (original.now) Object.defineProperty(performance, "now", original.now);
      else Reflect.deleteProperty(performance, "now");
      globalThis.requestAnimationFrame = original.raf;
      globalThis.cancelAnimationFrame = original.cancel;
      globalThis.setTimeout = original.timeout;
      globalThis.clearTimeout = original.clear;
    },
  };
}

export function runTranscriptRestoreDeadlineBrowserConformance(): string[] {
  const results: string[] = [];
  for (const offset of [0, -120]) {
    const { el, appendRow } = realScroller();
    const clock = controlledClocks();
    let masked = true;
    const saved: TranscriptViewport = {
      sessionId: `fixture-deadline-${offset}`,
      mode: "history",
      pageId: null,
      scrollOffset: offset,
      anchorKey: "missing-anchor",
      anchorOffset: 0,
      following: false,
      touchedAt: 0,
    };
    const refs = {
      parentRef: ref(el),
      stick: ref(false),
      freezeRef: ref(createFreezeAnchor()),
      viewportRestoreActiveRef: ref(true),
      cancelViewportRestoreRef: ref(noop),
      setMaskingViewportRestore: (value: boolean) => {
        masked = value;
      },
      setFollowingLive: noop,
      scrollbackBoundaryRef: ref({ requested: false }),
      pagingRef: ref({ beforeSeq: 30, reachedStart: false, loadingOlder: true }),
      requestOlderPageRef: ref(noop),
      requestVisibleScrollbackBoundaryRef: ref(noop),
    } as unknown as TranscriptSharedRefs;
    const stop = startViewportRestoreLoop({
      sessionId: saved.sessionId,
      mode: saved.mode,
      saved,
      canRestore: true,
      restoreOffset: true,
      refs,
      hydrationRef: ref({
        loading: false,
        itemsCount: 8,
        oldestLoadedSeq: 93,
        backfillingViewport: true,
      }),
      scrollbackFillRunRef: ref(0),
      scrollbackFillActiveRef: ref(true),
      setScrollbackLoading: noop,
    });
    try {
      clock.frame(16);
      appendRow();
      // The next frame reaches the budget with useful content and reachable
      // geometry, but not three identical frames since the history page.
      clock.frame(805);
      if (
        masked ||
        refs.stick.current ||
        Math.abs(el.scrollTop - offset) > 1 ||
        getTranscriptViewport(saved.sessionId, "history")?.following ||
        clock.pending() !== 0
      ) {
        throw new Error(
          `Soft deadline lost the detached viewport: expected=${offset}, actual=${el.scrollTop}, following=${refs.stick.current}, masked=${masked}`,
        );
      }
      results.push(`Late history geometry keeps detached offset ${offset} at the soft deadline`);
    } finally {
      stop();
      clock.close();
      el.remove();
    }
  }
  return results;
}

export async function runTranscriptLongTouchBrowserConformance(): Promise<string[]> {
  const { el } = realScroller();
  el.scrollTop = -100;
  const clock = controlledClocks();
  const refs = {
    stick: ref(false),
    freezeRef: ref(createFreezeAnchor()),
    nativeScrollActiveRef: ref(false),
    viewportRestoreActiveRef: ref(false),
    sessionIdRef: ref("fixture-long-touch"),
    workingRef: ref(false),
    managesScrollHistoryRef: ref(true),
    renderPausedRef: ref(false),
    setFollowingLive: noop,
    setRenderPausedForScroll: noop,
    setDrawerCatchupStep: noop,
    cancelHistoryRelease: noop,
    scheduleHistoryRelease: noop,
    historyPrefetchArmedRef: ref(true),
  } as unknown as TranscriptSharedRefs;
  const state: ScrollMutableState = {
    touching: true,
    pointerScrolling: false,
    magneticArmed: false,
    magneticSettling: false,
    magneticCancelled: false,
    directManipulationCount: 0,
    directManipulationShouldFollow: false,
    nativeScrollSettleTimer: undefined,
    directManipWatchdogTimer: undefined,
    driftRepinRaf: 0,
    lastMousePoint: null,
  };
  const core = createScrollCoreHelpers(el, false, refs, state);
  const events: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input, options) => {
    if (String(input) === "/api/telemetry/ui-logs" && typeof options?.body === "string") {
      const payload = JSON.parse(options.body) as { events: { code: string }[] };
      events.push(...payload.events.map((event) => event.code));
      return new Response(null, { status: 200 });
    }
    return originalFetch(input, options);
  }) as typeof fetch;
  try {
    core.markNativeScrollActive("touch");
    for (let i = 0; i < 13; i++) {
      clock.advance(550);
      el.scrollTop -= 2;
      core.tracker.onScrollSample(
        core.sGeom(),
        {
          following: false,
          nativeScrollActive: true,
          viewportRestoreActive: false,
          selfCorrection: false,
          hadReaderIntent: true,
        },
        core.sCtx(),
      );
      core.markNativeScrollActive("touch");
    }
    if (!refs.renderPausedRef.current) throw new Error("Long touch lost native ownership");
    state.touching = false;
    core.refreshInputWatchdog();
    core.markNativeScrollActive("touch");
    clock.advance(241);
    if (refs.renderPausedRef.current || refs.nativeScrollActiveRef.current || isUiTelemetryBusy()) {
      throw new Error("Long touch failed to release render and scroll ownership");
    }
    await flushUiTelemetry();
    if (!events.includes("transcript.scroll.anomaly.render_pause_stuck")) {
      throw new Error("Long touch did not reproduce the field warning");
    }
    return ["An active long touch emits the warning, then settles and releases rendering"];
  } finally {
    core.resetStuckInteraction();
    clock.close();
    globalThis.fetch = originalFetch;
    el.remove();
  }
}
