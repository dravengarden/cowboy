import { createClientOtel } from "./otel";
import { OtlpTransport } from "./otelTransport";
import type { BufferedPerformanceMonitor, PerformanceSurface } from "./services/performanceMonitor";
import { isUiTelemetryBusy } from "./uiTelemetry";

const CHECK_INTERVAL_MS = 5 * 60_000;
const MIN_IDLE_BUDGET_MS = 8;
const MAX_SAMPLES_PER_CHECK = 16;

function periodicCheck(check: () => void): () => void {
  const interval = setInterval(check, CHECK_INTERVAL_MS);
  return () => clearInterval(interval);
}

interface CaptureOptions {
  monitor: BufferedPerformanceMonitor;
  surface: PerformanceSurface;
  platform: "ios" | "macos" | "web";
  scheduleCheck?: (check: () => void) => () => void;
  transport?: OtlpTransport;
  interactionBusy?: () => boolean;
  onRefused?: () => void;
}

/** An explicitly enabled collector owns its own transport. The ordinary
 * telemetry timer and page-exit beacon never flush this queue. */
export function startPerformanceCapture({
  monitor,
  surface,
  platform,
  transport: suppliedTransport,
  onRefused,
  interactionBusy = isUiTelemetryBusy,
  scheduleCheck = periodicCheck,
}: CaptureOptions): { stop(): void; readonly droppedSamples: number } {
  if (!monitor.enabled || typeof requestIdleCallback !== "function" ||
    typeof cancelIdleCallback !== "function") {
    return { stop() {}, droppedSamples: 0 };
  }
  const transport = suppliedTransport ?? new OtlpTransport(async (url, init) => {
    const response = await globalThis.fetch(url, init);
    if (response.status === 403 && !init?.signal?.aborted) {
      stop();
      onRefused?.();
    }
    return response;
  });
  let client: ReturnType<typeof createClientOtel> | undefined;
  let idle: number | undefined;
  let stopped = false;
  let pageHidden = false;
  let collecting = false;
  let droppedSamples = 0;
  const canSend = (): boolean =>
    !stopped && !pageHidden && document.visibilityState === "visible" &&
    navigator.onLine !== false && !interactionBusy();

  const collect = async (): Promise<void> => {
    if (!canSend() || collecting) return;
    collecting = true;
    try {
      if (monitor.pending > 0) {
        const { samples, dropped } = monitor.drain(MAX_SAMPLES_PER_CHECK);
        droppedSamples += dropped;
        client ??= createClientOtel(transport, { platform, surface }, 0);
        for (const sample of samples) client.recordPerformanceSample(sample);
        await client.collect();
      }
      if (canSend()) await transport.flush({ canSend, keepalive: false, priority: "low" });
    } finally {
      collecting = false;
    }
  };

  const schedule = (): void => {
    if (idle !== undefined || collecting || !canSend() ||
      (monitor.pending === 0 && transport.pendingItems === 0)) return;
    idle = requestIdleCallback((deadline) => {
      idle = undefined;
      if (deadline.timeRemaining() >= MIN_IDLE_BUDGET_MS) void collect().catch(() => {});
    });
  };

  const cancelIdle = (): void => {
    if (idle === undefined) return;
    cancelIdleCallback(idle);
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
  const cancelCheck = scheduleCheck(schedule);
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelCheck();
    cancelIdle();
    transport.stop();
    monitor.reset();
    if (client) void client.stop().catch(() => {});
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
