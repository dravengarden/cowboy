import type { StallContext } from "./stallContext";
import { startPerformanceDrain } from "./performanceDrain";
// The same bounded memory-only monitor and delta encoder used by the
// interaction pilot. Stall transport is independent so that a Controller
// rolled back before main_thread_stall_v1 cannot refuse other operations.
import type { PerformanceEngine, PerformancePlatform } from "./frontendPerformancePolicy";
import { OtlpTransport } from "./otelTransport";
import { PERFORMANCE_TRANSPORT_MAX_AGE_MS } from "./performanceIdle";
import { newUuid } from "./uuid";
import {
  createPerformanceMonitor,
  type BufferedPerformanceMonitor,
  type PerformanceSurface,
  recordMainThreadStall,
  MAIN_THREAD_STALL_THRESHOLD_MS,
} from "./services/performanceMonitor";
import { isUiTelemetryBusy } from "./uiTelemetry";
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
  const supported = (
    globalThis.PerformanceObserver as
      | {
          supportedEntryTypes?: readonly string[];
        }
      | undefined
  )?.supportedEntryTypes;
  return supported?.includes("longtask") === true;
}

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

export interface MainThreadStallCapture {
  record(startedMs: number, durationMs: number, context?: StallContext): void;
  stop(): void;
}

/** Checks off the interaction path. No extra observer, exit flush, poll when
 * the pilot is off, or capture before a live capability observation. */
export function startMainThreadStallCapture({
  surface = "desktop",
  platform,
  engine,
  admitted,
  onRefused,
  monitor = createPerformanceMonitor(),
  transport: suppliedTransport,
  scheduleCheck,
}: StallCaptureOptions): MainThreadStallCapture {
  // Keep the existing independent OTLP boundary and its rollback behavior.
  const transport =
    suppliedTransport ??
    new OtlpTransport(
      async (url, init) => {
        const response = await globalThis.fetch(url, init);
        if ((response.status === 400 || response.status === 403) && !init?.signal?.aborted) {
          drain.stop();
          onRefused();
        }
        return response;
      },
      Date.now,
      newUuid,
      PERFORMANCE_TRANSPORT_MAX_AGE_MS,
    );
  const drain = startPerformanceDrain({
    monitor,
    operations: ["main_thread_stall"],
    surface,
    platform,
    engine,
    admitted,
    transport,
    ...(scheduleCheck && { scheduleCheck }),
    interactionBusy: isUiTelemetryBusy,
  });
  return {
    record(startedMs, durationMs, context) {
      if (drain.canRecord())
        recordMainThreadStall(monitor, startedMs, durationMs, surface, context);
    },
    stop: drain.stop,
  };
}
