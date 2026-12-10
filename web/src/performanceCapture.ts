import { startUiResponseCapture } from "./uiResponseCapture";
import { schedulePerformanceIdle, performanceIdleSampleLimit } from "./performanceIdle";
import type { PerformanceEngine, PerformancePlatform } from "./frontendPerformancePolicy";
import { startFrontendPerformanceSignals } from "./frontendPerformanceSignals";
import { OtlpTransport } from "./otelTransport";
import { encodePerformanceBatch } from "./performanceOtlp";
import {
  type BufferedPerformanceMonitor,
  type PerformanceCoverage,
  type PerformanceOperation,
  type PerformanceSurface,
  performanceOperations,
} from "./services/performanceMonitor";
import { isUiTelemetryBusy } from "./uiTelemetry";
import { newUuid } from "./uuid";

const CHECK_INTERVAL_MS = 5 * 60_000;
const MIN_IDLE_BUDGET_MS = 8;
const MAX_IDLE_TURNS_PER_CHECK = 4;
const OPERATIONS = Object.keys(performanceOperations) as PerformanceOperation[];
const EMPTY_COVERAGE: PerformanceCoverage = {
  begun: 0, ended: 0, droppedActive: 0, droppedBuffer: 0, pending: 0,
};

function periodicCheck(check: () => void): () => void {
  const interval = setInterval(check, CHECK_INTERVAL_MS);
  return () => clearInterval(interval);
}

interface CaptureOptions {
  monitor: BufferedPerformanceMonitor;
  uiResponse?: boolean;
  surface: PerformanceSurface;
  platform: PerformancePlatform;
  engine: PerformanceEngine;
  scheduleCheck?: (check: () => void) => () => void;
  transport?: OtlpTransport;
  interactionBusy?: () => boolean;
  onRefused?: () => void;
}

/** An explicitly enabled collector owns its own transport. The ordinary
 * telemetry timer and page-exit beacon never flush this queue. */
export function startPerformanceCapture({
  monitor,
  uiResponse = false,
  surface,
  platform,
  engine,
  transport: suppliedTransport,
  onRefused,
  interactionBusy = isUiTelemetryBusy,
  scheduleCheck = periodicCheck,
}: CaptureOptions): { stop(): void; readonly droppedSamples: number } {
  if (!monitor.enabled) {
    return { stop() {}, droppedSamples: 0 };
  }
  const transport = suppliedTransport ?? new OtlpTransport(async (url, init) => {
    const response = await globalThis.fetch(url, init);
    if (response.status === 403 && !init?.signal?.aborted) {
      stop();
      onRefused?.();
    }
    return response;
  }, Date.now, newUuid, 3 * CHECK_INTERVAL_MS);
  const page = newUuid();
  const startedAt = Date.now();
  const identity = {
    surface,
    platform,
    engine,
    build: document.querySelector<HTMLMetaElement>('meta[name="cowboy-web-build"]')?.content ?? "unknown",
  };
  const attempted = new Map<PerformanceOperation, { sequence: number; counts: PerformanceCoverage; at: number }>();
  let idle: (() => void) | undefined;
  let stopped = false;
  let pageHidden = false;
  let collecting = false;
  let droppedSamples = 0;
  let capturedRevision = 0;
  let turns = 0;
  const canSend = (): boolean =>
    !stopped && !pageHidden && document.visibilityState === "visible" &&
    navigator.onLine !== false && !interactionBusy();

  const collect = async (): Promise<void> => {
    if (!canSend() || collecting) return;
    collecting = true;
    try {
      if (monitor.pending > 0 || monitor.revision !== capturedRevision) {
        capturedRevision = monitor.revision;
        const { samples, dropped } = monitor.drain(performanceIdleSampleLimit());
        droppedSamples += dropped;
        const at = Date.now();
        for (const operation of OPERATIONS) {
          const batch = samples.filter((sample) => sample.operation === operation && sample.surface === surface);
          const prior = attempted.get(operation);
          const previous = prior?.counts ?? EMPTY_COVERAGE;
          const current = monitor.coverage(operation);
          if (batch.length === 0 && current.begun === previous.begun &&
            current.ended === previous.ended && current.pending === previous.pending) continue;
          const sequence = (prior?.sequence ?? 0) + 1;
          const { bytes, points } = encodePerformanceBatch(operation, batch, identity, {
            page, sequence, previous, current, fromMs: Math.min(prior?.at ?? startedAt, at), toMs: at,
          });
          attempted.set(operation, { sequence, counts: current, at });
          transport.enqueue("metrics", bytes, points);
        }
      }
      if (canSend()) await transport.flush({ canSend, keepalive: false, priority: "low" });
    } finally {
      collecting = false;
      if (turns > 0 && monitor.pending > 0) schedule();
    }
  };

  const schedule = (): void => {
    if (turns === 0 || idle !== undefined || collecting || !canSend() ||
      (monitor.pending === 0 && monitor.revision === capturedRevision && transport.pendingItems === 0)) return;
    idle = schedulePerformanceIdle((budget) => {
      idle = undefined;
      turns--;
      if (budget >= MIN_IDLE_BUDGET_MS) void collect().catch(() => {});
    });
  };

  const cancelIdle = (): void => {
    if (idle === undefined) return;
    idle();
    idle = undefined;
  };
  const onPageHide = (): void => {
    pageHidden = true;
    cancelIdle();
  };
  const onPageShow = (): void => { pageHidden = false; };
  const onVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") cancelIdle();
  };
  const cancelCheck = scheduleCheck(() => {
    turns = MAX_IDLE_TURNS_PER_CHECK;
    schedule();
  });
  const stopUiResponse = uiResponse ? startUiResponseCapture(monitor, surface) : () => {};
  const stopSignals = startFrontendPerformanceSignals(monitor, surface, engine, uiResponse);
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelCheck();
    cancelIdle();
    stopSignals();
    stopUiResponse();
    transport.stop();
    monitor.reset();
    globalThis.removeEventListener("cowboy:product-sign-out", stop);
    globalThis.removeEventListener("pagehide", onPageHide);
    globalThis.removeEventListener("pageshow", onPageShow);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
  globalThis.addEventListener("cowboy:product-sign-out", stop);
  globalThis.addEventListener("pagehide", onPageHide);
  globalThis.addEventListener("pageshow", onPageShow);
  document.addEventListener("visibilitychange", onVisibilityChange);
  return { stop, get droppedSamples() { return droppedSamples; } };
}
