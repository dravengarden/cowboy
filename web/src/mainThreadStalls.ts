import type { StallContext } from "./stallContext";
import { schedulePerformanceIdle, performanceIdleSampleLimit } from "./performanceIdle";
// The same bounded memory-only monitor and delta encoder used by the
// interaction pilot. Stall transport is independent so that a Controller
// rolled back before main_thread_stall_v1 cannot refuse other operations.
import type { PerformanceEngine, PerformancePlatform } from "./frontendPerformancePolicy";
import { OtlpTransport } from "./otelTransport";
import { encodePerformanceBatch } from "./performanceOtlp";
import {
  createPerformanceMonitor,
  type BufferedPerformanceMonitor,
  type PerformanceCoverage,
  type PerformanceSurface,
  recordMainThreadStall,
  MAIN_THREAD_STALL_THRESHOLD_MS,
} from "./services/performanceMonitor";
import { isUiTelemetryBusy } from "./uiTelemetry";
import { newUuid } from "./uuid";
export { recordMainThreadStall, routeObservedStalls } from "./services/performanceMonitor";

// Main-thread stall evidence where the `longtask` entry type is missing.
//
// WebKit (Safari, the iOS PWA and native shells) exposes no long-task
// entries, so Matrix reported no jank at all from those clients. A timer that
// fires late by much more than its period proves the main thread was busy for
// that long. Only visible pages count: hidden pages are throttled on purpose.

export const STALL_TICK_MS = 100;
/** Same threshold as a long task: work that blocked input for 50 ms. */
export const STALL_THRESHOLD_MS = MAIN_THREAD_STALL_THRESHOLD_MS;

export interface StallClock {
  now(): number;
  visible(): boolean;
}

/** Feed one timer tick; returns the stall length when the tick was late. */
export function stallDetector(clock: StallClock): () => number | null {
  let last = clock.now();
  let wasVisible = clock.visible();
  return () => {
    const now = clock.now();
    const visible = clock.visible();
    const late = now - last - STALL_TICK_MS;
    const counted = visible && wasVisible;
    last = now;
    wasVisible = visible;
    return counted && late >= STALL_THRESHOLD_MS ? late : null;
  };
}

export function longTaskEntriesSupported(): boolean {
  const supported = (globalThis.PerformanceObserver as {
    supportedEntryTypes?: readonly string[];
  } | undefined)
    ?.supportedEntryTypes;
  return supported?.includes("longtask") === true;
}

const CHECK_MS = 5 * 60_000;
const EMPTY_COVERAGE: PerformanceCoverage = {
  begun: 0, ended: 0, droppedActive: 0, droppedBuffer: 0, pending: 0,
};

interface StallCaptureOptions {
  surface?: PerformanceSurface;
  platform: PerformancePlatform;
  engine: PerformanceEngine;
  admitted: () => boolean;
  onRefused: () => void;
  // Test fixture uses the ordinary monitor and a controlled idle check.
  monitor?: BufferedPerformanceMonitor;
  transport?: OtlpTransport;
  scheduleCheck?: (check: () => void) => () => void;
}

function periodicCheck(check: () => void): () => void {
  const timer = setInterval(check, CHECK_MS);
  return () => clearInterval(timer);
}

export interface MainThreadStallCapture {
  record(startedMs: number, durationMs: number, context?: StallContext): void;
  stop(): void;
}

/** Checks off the interaction path. No extra observer, exit flush, poll when
 * the pilot is off, or capture before a live capability observation. */
export function startMainThreadStallCapture({
  surface = "desktop", platform, engine, admitted, onRefused,
  monitor = createPerformanceMonitor(), transport: suppliedTransport,
  scheduleCheck = periodicCheck,
}: StallCaptureOptions): MainThreadStallCapture {
  const page = newUuid();
  const identity = {
    surface, platform, engine,
    build: document.querySelector<HTMLMetaElement>('meta[name="cowboy-web-build"]')?.content ?? "unknown",
  };
  let prior = EMPTY_COVERAGE;
  let sequence = 0;
  let fromMs = Date.now();
  let revision = 0;
  let turns = 0;
  let idle: (() => void) | undefined;
  let collecting = false;
  let stopped = false;
  let hidden = false;
  const transport = suppliedTransport ?? new OtlpTransport(async (url, init) => {
    const response = await globalThis.fetch(url, init);
    // Rollback may happen between the last live status and this request.
    // Resume legacy stall reporting without disabling the other operations.
    if ((response.status === 400 || response.status === 403) && !init?.signal?.aborted) {
      stop();
      onRefused();
    }
    return response;
  }, Date.now, newUuid, 3 * CHECK_MS);
  const canSend = (): boolean =>
    !stopped && admitted() && !hidden && document.visibilityState === "visible" &&
    navigator.onLine !== false && !isUiTelemetryBusy();
  const collect = async (): Promise<void> => {
    if (!canSend() || collecting) return;
    collecting = true;
    try {
      if (monitor.pending > 0 || monitor.revision !== revision) {
        revision = monitor.revision;
        const { samples } = monitor.drain(performanceIdleSampleLimit());
        const current = monitor.coverage("main_thread_stall");
        const now = Date.now();
        const { bytes, points } = encodePerformanceBatch("main_thread_stall", samples, identity, {
          page, sequence: ++sequence, previous: prior, current,
          fromMs: Math.min(fromMs, now), toMs: now,
        });
        prior = current;
        fromMs = now;
        transport.enqueue("metrics", bytes, points);
      }
      if (canSend()) await transport.flush({ canSend, keepalive: false, priority: "low" });
    } finally {
      collecting = false;
      if (monitor.pending > 0) schedule();
    }
  };
  const schedule = (): void => {
    if (turns === 0 || idle !== undefined || collecting || !canSend() ||
      (monitor.pending === 0 && revision === monitor.revision && transport.pendingItems === 0)) return;
    idle = schedulePerformanceIdle((budget) => {
      idle = undefined;
      turns--;
      if (budget >= 8) void collect().catch(() => {});
    });
  };
  const cancelIdle = (): void => {
    if (idle !== undefined) idle();
    idle = undefined;
  };
  const onPageHide = (): void => { hidden = true; cancelIdle(); };
  const onPageShow = (): void => { hidden = false; };
  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") cancelIdle();
  };
  const cancelCheck = scheduleCheck(() => { turns = 4; schedule(); });
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelCheck();
    cancelIdle();
    transport.stop();
    monitor.reset();
    globalThis.removeEventListener("pagehide", onPageHide);
    globalThis.removeEventListener("pageshow", onPageShow);
    document.removeEventListener("visibilitychange", onVisibility);
  };
  globalThis.addEventListener("pagehide", onPageHide);
  globalThis.addEventListener("pageshow", onPageShow);
  document.addEventListener("visibilitychange", onVisibility);
  return {
    record(startedMs, durationMs, context) {
      if (!stopped && admitted() && !hidden && document.visibilityState === "visible") {
        recordMainThreadStall(monitor, startedMs, durationMs, surface, context);
      }
    },
    stop,
  };
}
