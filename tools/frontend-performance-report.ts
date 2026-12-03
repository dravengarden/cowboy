import { isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import {
  type PerformanceOperation,
  type PerformanceOperationDefinition,
  performanceOperations,
} from "../web/src/services/performanceMonitor.ts";
import { Command } from "./lib/command.ts";

const DEFAULT_OPERATION = "session.switch";
const BOUNDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120];
const PAGE_SIZE = 128;
const MAX_PAGES = 16;
const MIN_P95_SAMPLES = 20;
const DAY_MS = 86_400_000;
const LOCAL_ISSUES = new Set([
  "query_budget_exhausted",
  "requested_window_precedes_retained_evidence",
  "writer_health_inventory_truncated",
  "writer_history_compacted",
]);

type Fields = Record<string, string | number | boolean | null>;
type ObjectValue = Record<string, unknown>;

function object(value: unknown): ObjectValue {
  return value && typeof value === "object" ? (value as ObjectValue) : {};
}

function bucketCount(value: unknown): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1e9 ? n : NaN;
}

interface Group {
  labels: Record<string, string>;
  buckets: number[];
  count: number;
}

interface Rollup {
  groups: Record<string, Group>;
  issues: Set<string>;
  records: number;
}

function dimension(attrs: ObjectValue, key: string, allowed: readonly string[]): string | null {
  const value = attrs[key];
  return typeof value === "string" && allowed.includes(value) ? value : null;
}

function addRecord(state: Rollup, raw: unknown, instrument: string, milestones: string[]): void {
  const entry = object(raw);
  // Logs can use the same event name as an instrument.
  if (entry.signal === "logs" || entry.signal === "traces") return;
  const metric = object(entry.metric);
  const histogram = object(metric.histogram);
  const points = histogram.dataPoints;
  const point = Array.isArray(points) && points.length === 1 ? object(points[0]) : {};
  const bounds: unknown = point.explicitBounds;
  const buckets = Array.isArray(point.bucketCounts) ? point.bucketCounts.map(bucketCount) : [];
  const count = bucketCount(point.count);
  if (
    entry.signal !== "metrics" ||
    entry.event !== instrument ||
    metric.name !== instrument ||
    metric.unit !== "s" ||
    histogram.aggregationTemporality !== 1 ||
    !Array.isArray(bounds) ||
    bounds.length !== BOUNDS.length ||
    !bounds.every((bound, index) => bound === BOUNDS[index]) ||
    buckets.length !== BOUNDS.length + 1 ||
    buckets.reduce((sum, bucket) => sum + bucket, 0) !== count
  ) {
    state.issues.add("incompatible_histogram");
    return;
  }
  const attrs = object(entry.attributes);
  const platform = dimension(attrs, "platform", ["web", "macos", "ios", "other"]);
  const surface = dimension(attrs, "surface", ["desktop", "tablet", "mobile", "other"]);
  const milestone = dimension(attrs, "milestone", milestones);
  const outcome = dimension(attrs, "outcome", [
    "completed",
    "failed",
    "superseded",
    "cancelled",
    "timeout",
  ]);
  if (!platform || !surface || !milestone || !outcome) {
    state.issues.add("incompatible_dimensions");
    return;
  }
  const labels = { platform, surface, milestone, outcome };
  const key = Object.values(labels).join("/");
  const group = (state.groups[key] ??= { labels, buckets: buckets.map(() => 0), count: 0 });
  group.count += count;
  for (const [index, bucket] of buckets.entries()) {
    group.buckets[index] = (group.buckets[index] ?? 0) + bucket;
  }
  state.records++;
}

function p95(group: Group): number | null {
  let remaining = Math.ceil(group.count * 0.95);
  for (const [index, count] of group.buckets.entries()) {
    remaining -= count;
    if (remaining <= 0) {
      const bound = BOUNDS[index];
      return bound === undefined ? null : bound * 1000;
    }
  }
  return null;
}

type QueryPage = (after?: string) => Promise<unknown>;

export async function performanceReport(
  read: QueryPage,
  from: number,
  to: number,
  operation: PerformanceOperation = DEFAULT_OPERATION,
) {
  const definition: PerformanceOperationDefinition = performanceOperations[operation];
  const milestones = [
    "end",
    ...Object.values(definition.milestones),
    ...Object.values(definition.intervalsToEnd ?? {}),
  ];
  const prefix = operation.replace(".", "_");
  const state: Rollup = { groups: {}, issues: new Set(), records: 0 };
  const cursors = new Set<string>();
  let after: string | undefined;
  for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber++) {
    const report = object(await read(after).catch(() => null));
    const results = Array.isArray(report.results) ? report.results : [];
    const page = object(object(results[0]).result);
    const coverage = object(page.coverage);
    if (
      report.schema !== "cowboy.logs.report/v1" ||
      report.sources_complete !== true ||
      results.length !== 1 ||
      page.schema !== "cowboy.logs.page/v1" ||
      !Array.isArray(page.items) ||
      page.items.length > PAGE_SIZE ||
      !Array.isArray(coverage.issues) ||
      typeof coverage.truncated !== "boolean"
    ) {
      state.issues.add("source_unavailable");
      break;
    }
    for (const issue of coverage.issues) {
      state.issues.add(
        typeof issue === "string" && LOCAL_ISSUES.has(issue) ? issue : "local_evidence_incomplete",
      );
    }
    for (const item of page.items) addRecord(state, item, definition.metric, milestones);
    if (state.issues.has("query_budget_exhausted")) break;

    const cursor = page.next_cursor;
    if (cursor === null && !coverage.truncated) break;
    if (
      !coverage.truncated ||
      typeof cursor !== "string" ||
      !cursor ||
      cursor.length > 2048 ||
      cursors.has(cursor)
    ) {
      state.issues.add("incomplete_pagination");
      break;
    }
    cursors.add(cursor);
    after = cursor;
    if (pageNumber === MAX_PAGES - 1) state.issues.add("page_budget_exhausted");
  }

  const complete = state.issues.size === 0;
  const base = {
    schema_version: 1,
    from_ms: from,
    to_ms: to,
    local_query_complete: complete,
    // A complete local scan cannot prove that all browsers delivered data.
    client_coverage: "unknown",
  };
  const row = (code: string, msg: string, fields: Fields) => {
    const payload: Fields = { ...base, ...fields };
    return {
      ts_ms: to,
      level: "info",
      service: "cowboy-frontend-performance",
      code: `${prefix}.${code}`,
      msg,
      fields: payload,
    };
  };
  return [
    row("coverage", `${definition.label} evidence coverage`, {
      histogram_records: state.records,
      issues: [...state.issues].sort().join(",") || null,
    }),
    ...Object.entries(state.groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, group]) =>
        row("histogram", `${definition.label} duration distribution`, {
          ...group.labels,
          samples: group.count,
          p95_upper_bound_ms: complete && group.count >= MIN_P95_SAMPLES ? p95(group) : null,
          bucket_counts: group.buckets.join(","),
          bucket_upper_bounds_ms: BOUNDS.map((value) => value * 1000).join(","),
        }),
      ),
  ];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      directory: { type: "string" },
      cowboy: { type: "string", default: "cowboy" },
      operation: { type: "string", default: DEFAULT_OPERATION },
      "from-ms": { type: "string" },
      "to-ms": { type: "string" },
    },
  });
  const { directory, cowboy } = values;
  if (!directory || !isAbsolute(directory)) {
    throw new Error("Pass --directory with the absolute Cowboy local logs path");
  }
  if (!Object.hasOwn(performanceOperations, values.operation)) {
    throw new Error(
      `Pass --operation with one of ${Object.keys(performanceOperations).join(", ")}`,
    );
  }
  const operation = values.operation as PerformanceOperation;
  const now = Date.now();
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const to = values["to-ms"] === undefined ? today : Number(values["to-ms"]);
  const from = values["from-ms"] === undefined ? to - DAY_MS : Number(values["from-ms"]);
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to <= from ||
    to > now ||
    to - from > DAY_MS
  ) {
    throw new Error("Pass a closed Unix-millisecond window of at most one day");
  }
  const timeout = AbortSignal.timeout(20_000);
  const rows = await performanceReport(
    async (after) => {
      if (timeout.aborted) return null;
      const result = await new Command(cowboy, {
        args: [
          "logs",
          "--directory",
          directory,
          "query",
          "--event",
          performanceOperations[operation].metric,
          "--service",
          "cowboy-web",
          "--from",
          String(from),
          "--to",
          String(to),
          "--limit",
          String(PAGE_SIZE),
          ...(after ? ["--after", after] : []),
        ],
        signal: timeout,
        stderr: "null",
      }).output();
      if (!result.success) return null;
      return JSON.parse(new TextDecoder().decode(result.stdout)) as unknown;
    },
    from,
    to,
    operation,
  );
  for (const row of rows) console.log(JSON.stringify(row));
}

if (import.meta.main) await main();
