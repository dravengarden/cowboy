import { test } from "bun:test";
import { assertEquals } from "./test-assert.ts";
import { performanceReport } from "./frontend-performance-report.ts";

const bounds = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120];
const SWITCH_METRIC = "cowboy.client.performance.session_switch.duration";

function record(count: number, bucket: number, temporality = 1) {
  return {
    signal: "metrics",
    event: SWITCH_METRIC,
    attributes: { platform: "ios", surface: "mobile", milestone: "history", outcome: "completed" },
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

test("merges compatible delta buckets across pages and retains unknown client coverage", async () => {
  const rows = await performanceReport(
    async (cursor) => (cursor ? report([record(5, 5)]) : report([record(95, 3)], "next")),
    1000,
    2000,
  );
  const { from_ms, to_ms, issues, ...coverage } = rows[0].fields;
  assertEquals([from_ms, to_ms, issues], [1000, 2000, null]);
  assertEquals(coverage, {
    schema_version: 1,
    local_query_complete: true,
    client_coverage: "unknown",
    histogram_records: 2,
  });
  assertEquals(rows[1].fields.surface, "mobile");
  assertEquals(rows[1].fields.samples, 100);
  assertEquals(rows[1].fields.p95_upper_bound_ms, 50);
  assertEquals(rows[1].fields.bucket_counts, "0,0,0,95,0,5,0,0,0,0,0,0,0,0,0");
});

test("suppresses the percentile for invalid, incomplete, tiny, or overflow-only data", async () => {
  for (const read of [
    async () => report([record(25, 3), record(10, 0, 2)]),
    async () => report([record(25, 3)], null, ["requested_window_precedes_retained_evidence"]),
    async () => report([record(19, 3)]),
    async () => report([record(25, bounds.length)]),
    async () => report([record(25, 3)], "repeating"),
    async () => report([record(25, 3), { ...record(20, 3), attributes: {} }]),
  ]) {
    const rows = await performanceReport(read, 1000, 2000);
    assertEquals(rows[1].fields.p95_upper_bound_ms, null);
  }
});

test("bounds continuation and reports missing sources instead of claiming an empty window", async () => {
  let requests = 0;
  const bounded = await performanceReport(
    async () => report([record(5, 3)], String(++requests)),
    1000,
    2000,
  );
  assertEquals(requests, 16);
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
