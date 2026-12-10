import type { UiResponseLabels } from "./uiResponseLabels";
import type { StallContext } from "./stallContext";
import { type HrTime, ValueType } from "@opentelemetry/api";
import { ProtobufMetricsSerializer } from "@opentelemetry/otlp-transformer";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  AggregationTemporality,
  DataPointType,
  type HistogramMetricData,
} from "@opentelemetry/sdk-metrics";
import type { PerformanceEngine, PerformancePlatform } from "./frontendPerformancePolicy";
import {
  type PerformanceCoverage,
  type PerformanceOperation,
  type PerformanceOperationDefinition,
  type PerformanceSample,
  type PerformanceSurface,
  performanceBounds,
  performanceOperations,
} from "./services/performanceMonitor";

export interface PerformanceIdentity {
  surface: PerformanceSurface;
  platform: PerformancePlatform;
  engine: PerformanceEngine;
  build: string;
}

export interface PerformanceDelivery {
  page: string;
  sequence: number;
  previous: PerformanceCoverage;
  current: PerformanceCoverage;
  fromMs: number;
  toMs: number;
}

function epochTime(epochMs: number): HrTime {
  return [Math.floor(epochMs / 1000), (epochMs % 1000) * 1_000_000];
}

type Point = HistogramMetricData["dataPoints"][number];

/** Form one immutable OTLP request for one operation. Histogram and delivery
 * counts share admission and the transport's retry identity. */
export function encodePerformanceBatch(
  operation: PerformanceOperation,
  samples: readonly PerformanceSample[],
  identity: PerformanceIdentity,
  delivery: PerformanceDelivery,
): { bytes: Uint8Array | undefined; points: number } {
  const definition: PerformanceOperationDefinition = performanceOperations[operation];
  const dataPoints = new Map<string, Point>();
  const startTime = epochTime(delivery.fromMs);
  const endTime = epochTime(delivery.toMs);
  const metadata = {
    engine: identity.engine,
    build: identity.build,
    page: delivery.page,
    sequence: delivery.sequence,
    begun: delivery.current.begun,
    begun_before: delivery.previous.begun,
    ended: delivery.current.ended,
    dropped_active: delivery.current.droppedActive,
    dropped_active_before: delivery.previous.droppedActive,
    dropped_buffer: delivery.current.droppedBuffer,
    dropped_buffer_before: delivery.previous.droppedBuffer,
    pending: delivery.current.pending,
    pending_before: delivery.previous.pending,
  };
  const point = (milestone: string, outcome: string, source: string | undefined, context?: StallContext, uiResponse?: UiResponseLabels): Point => {
    const key = [milestone, outcome, source, ...Object.values(context ?? {}), ...Object.values(uiResponse ?? {})].join("/");
    let row = dataPoints.get(key);
    if (!row) {
      row = {
        startTime,
        endTime,
        attributes: { ...metadata, milestone, outcome, ...(source && { source }), ...context, ...uiResponse },
        value: {
          buckets: { boundaries: performanceBounds, counts: performanceBounds.map(() => 0).concat(0) },
          count: 0,
          sum: 0,
        },
      };
      dataPoints.set(key, row);
    }
    return row;
  };
  for (const sample of samples) {
    const source = operation === "session.switch" ? sample.source ?? "unknown" : undefined;
    const record = (milestone: string, milliseconds: number): void => {
      const seconds = milliseconds / 1000;
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 1800) return;
      const { value } = point(milestone, sample.outcome, source, milestone === "context" || milestone === "observed" ? sample.stallContext : undefined, sample.uiResponse);
      const first = performanceBounds.findIndex((bound) => seconds <= bound);
      const index = first < 0 ? performanceBounds.length : first;
      value.buckets.counts[index] = (value.buckets.counts[index] ?? 0) + 1;
      value.count++;
      value.sum = (value.sum ?? 0) + seconds;
    };
    record("end", sample.durationMs);
    for (const [mark, milliseconds] of Object.entries(sample.milestones)) {
      const milestone = definition.milestones[mark];
      if (milestone === undefined) continue;
      record(milestone, milliseconds);
      const interval = definition.intervalsToEnd?.[mark];
      if (interval) record(interval, sample.durationMs - milliseconds);
    }
  }
  // Preserve coverage when every begun operation is still active or was dropped.
  if (dataPoints.size === 0) point("coverage", "completed", undefined);
  const metric: HistogramMetricData = {
    descriptor: { name: definition.metric, unit: "s", description: "", valueType: ValueType.DOUBLE },
    aggregationTemporality: AggregationTemporality.DELTA,
    dataPointType: DataPointType.HISTOGRAM,
    dataPoints: [...dataPoints.values()],
  };
  return {
    bytes: ProtobufMetricsSerializer.serializeRequest({
      resource: resourceFromAttributes({
        "service.name": "cowboy-web",
        "cowboy.platform": identity.platform,
        "cowboy.surface": identity.surface,
      }),
      scopeMetrics: [{ scope: { name: "cowboy.web", version: "2" }, metrics: [metric] }],
    }),
    points: dataPoints.size,
  };
}
