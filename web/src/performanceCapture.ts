import { startUiResponseCapture } from "./uiResponseCapture";
import type { PerformanceEngine, PerformancePlatform } from "./frontendPerformancePolicy";
import { startFrontendPerformanceSignals } from "./frontendPerformanceSignals";
import type { OtlpTransport } from "./otelTransport";
import { startPerformanceDrain } from "./performanceDrain";
import {
  type BufferedPerformanceMonitor,
  type PerformanceOperation,
  type PerformanceSurface,
  performanceOperations,
} from "./services/performanceMonitor";
import { isUiTelemetryBusy } from "./uiTelemetry";

const OPERATIONS = Object.keys(performanceOperations) as PerformanceOperation[];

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
  transport,
  onRefused,
  interactionBusy = isUiTelemetryBusy,
  scheduleCheck,
}: CaptureOptions): { stop(): void; readonly droppedSamples: number } {
  if (!monitor.enabled) {
    return { stop() {}, droppedSamples: 0 };
  }
  const stopUiResponse = uiResponse ? startUiResponseCapture(monitor, surface) : () => {};
  const stopSignals = startFrontendPerformanceSignals(monitor, surface, engine, uiResponse);
  return startPerformanceDrain({
    monitor,
    operations: OPERATIONS,
    surface,
    platform,
    engine,
    interactionBusy,
    ...(transport && { transport }),
    ...(scheduleCheck && { scheduleCheck }),
    ...(onRefused && { onRefused }),
    refused: (status) => status === 403,
    onStop() {
      stopSignals();
      stopUiResponse();
    },
  });
}
