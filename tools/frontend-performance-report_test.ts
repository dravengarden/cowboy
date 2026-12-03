import { test } from "bun:test";
import { assertEquals } from "./test-assert.ts";
import { performanceBounds } from "../web/src/services/performanceMonitor.ts";
import { performanceReport } from "./frontend-performance-report.ts";

const bounds = performanceBounds;
const SWITCH_METRIC = "cowboy.client.performance.session_switch.duration";

function record(
  count: number,
  bucket: number,
  sequence = 1,
  begunBefore = 0,
  begun = begunBefore + count,
  temporality = 1,
) {
  return {
    signal: "metrics",
    event: SWITCH_METRIC,
    attributes: {
      platform: "web",
      surface: "desktop",
      engine: "blink",
      build: "cowboy-v1796290000000",
      source: "network",
      milestone: "end",
      outcome: "completed",
      page: "a".repeat(32),
      sequence,
      begun,
      begun_before: begunBefore,
      ended: begun,
      dropped_active: 0,
      dropped_active_before: 0,
      dropped_buffer: 0,
      dropped_buffer_before: 0,
      pending: 0,
      pending_before: 0,
    },
    metric: {
      name: SWITCH_METRIC,
      unit: "s",
      histogram: {
        aggregationTemporality: temporality,
        dataPoints: [
          {
            count: String(count),
            explicitBounds: bounds,
            bucketCounts: Array.from({ length: bounds.length + 1 }, (_, i) =>
              String(i === bucket ? count : 0),
            ),
          },
        ],
      },
    },
  };
}

function report(items: unknown[], nextCursor: string | null = null, issues: string[] = []) {
  return {
    schema: "cowboy.logs.report/v1",
    sources_complete: true,
    results: [
      {
        result: {
          schema: "cowboy.logs.page/v1",
          items,
          next_cursor: nextCursor,
          coverage: { issues, truncated: nextCursor !== null },
        },
      },
    ],
  };
}

test("merges delta buckets, counts retried points once, and marks the unobserved tail", async () => {
  const first = record(16, 3);
  const second = record(8, 5, 2, 16);
  const rows = await performanceReport(
    async (cursor) => (cursor ? report([first, second]) : report([first], "next")),
    1000,
    2000,
  );
  const coverage = rows[0]!.fields;
  assertEquals([coverage.from_ms, coverage.to_ms, coverage.issues], [1000, 2000, null]);
  assertEquals(coverage.schema_version, 2);
  assertEquals(coverage.local_query_complete, true);
  assertEquals(coverage.client_coverage, 1);
  assertEquals(coverage.histogram_records, 2);
  assertEquals(coverage.unobserved_page_tail, "unknown");
  assertEquals(rows[1]!.fields.surface, "desktop");
  assertEquals(rows[1]!.fields.build, "cowboy-v1796290000000");
  assertEquals(rows[1]!.fields.samples, 24);
  assertEquals(rows[1]!.fields.p50_upper_bound_ms, 33);
  assertEquals(rows[1]!.fields.p95_upper_bound_ms, 75);
});

test("suppresses percentiles for losses, conflicts, incomplete, tiny or overflow-only data", async () => {
  const first = record(16, 3);
  const second = record(8, 5, 2, 16);
  const complete = [first, second];
  for (const read of [
    async () => report([first, record(8, 5, 3, 40)], null),
    async () => report([...complete, record(16, 4)]),
    async () => report(complete, null, ["requested_window_precedes_retained_evidence"]),
    async () => report([first]),
    async () => report([record(16, bounds.length), record(8, bounds.length, 2, 16)]),
    async () => report(complete, "repeating"),
    async () => report([...complete, { ...first, attributes: {} }]),
    async () => report([...complete, record(8, 5, 3, 24, 32, 2)]),
  ]) {
    const rows = await performanceReport(read, 1000, 2000);
    assertEquals(rows[1]!.fields.p95_upper_bound_ms, null);
  }
  const gaps = await performanceReport(
    async () => report([first, record(8, 5, 3, 40)]),
    1000,
    2000,
  );
  assertEquals(gaps[0]!.fields.sequence_gaps, 1);
  assertEquals(gaps[0]!.fields.missing_samples, 24);
});
test("bounds continuation and reports missing sources instead of claiming an empty window", async () => {
  let requests = 0;
  const bounded = await performanceReport(
    async () => report([record(5, 3)], String(++requests)),
    1000,
    2000,
  );
  assertEquals(requests, 64);
  assertEquals(bounded[0].fields.issues, "page_budget_exhausted");
  assertEquals(bounded[1].fields.p95_upper_bound_ms, null);
  const unavailable = await performanceReport(
    async () => {
      throw new Error("invalid source response");
    },
    1000,
    2000,
  );
  assertEquals(unavailable.length, 1);
  assertEquals(unavailable[0].fields.issues, "source_unavailable");
});
