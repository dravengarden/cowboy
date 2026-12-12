import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "bun:test";
import { assert, assertEquals } from "../../../../tools/test-assert.ts";
import type { EvalsSeriesPoint } from "../api/evalsApi";
import { metricFixture, overviewFixture } from "../fixtures/evalsFixture";
import { ControlChart } from "./ControlChart";
import { HistogramEcdf } from "./HistogramEcdf";
import { ParetoBars } from "./ParetoBars";
import { bandPaths, isolatedIntervals, linePaths, niceTicks, valueDomain } from "./scale";
import { SmallMultiples } from "./SmallMultiples";
import { Sparkline, sparklineLabel } from "./Sparkline";
import { seriesDomain, TimeSeriesBand } from "./TimeSeriesBand";
import { drilldownFixture } from "../fixtures/evalsFixture";

const identity = (value: number) => value;
const point = (
  x: number,
  estimate: number | null,
  ci: [number, number] | null = null,
  partial = false,
) => ({ x, estimate, ci, partial });

test("scales ignore null estimates and intervals, and pad a flat series", () => {
  assertEquals(valueDomain([]), [0, 1]);
  assertEquals(valueDomain([point(0, null), point(1, null)]), [0, 1]);
  assertEquals(valueDomain([point(0, 2), point(1, 2)]), [1.8, 2.2]);
  const [low, high] = valueDomain([point(0, 1, [0.5, 1.5]), point(1, null), point(2, 2)]);
  assert(low < 0.5 && high > 2);
  assertEquals(niceTicks([0, 1], 4), [0, 0.25, 0.5, 0.75, 1]);
});

test("gaps stay gaps: lines and bands split at nulls; lone intervals become whiskers", () => {
  const points = [
    point(0, 1, [0, 2]),
    point(1, 2, [1, 3]),
    point(2, null),
    point(3, 1, [0, 2]),
    point(4, 1),
    point(5, 2, [1, 3]),
    point(6, 3, [2, 4]),
  ];
  assertEquals(linePaths(points, identity, identity).length, 2);
  assertEquals(bandPaths(points, identity, identity).length, 2);
  assertEquals(
    isolatedIntervals(points).map((p) => p.x),
    [3],
  );
});

test("the series chart shades partial buckets, hollows null-CI points and draws release ticks", () => {
  const data = metricFixture(
    new URLSearchParams({ metric: "evals-cache/cache_hit_ratio", window: "28d" }),
  );
  const points = data.series[0]!.points;
  assertEquals(points.at(-1)!.partial, true);
  assert(points.some((p) => p.ci === null));
  const html = renderToStaticMarkup(
    createElement(TimeSeriesBand, {
      points,
      unit: "ratio",
      markers: data.release_markers,
      label: "Cache hit ratio",
    }),
  );
  assertEquals(html.match(/data-evals-partial-bucket/g)?.length, 1);
  assert(html.includes("data-evals-ci-band"));
  assert(html.includes("data-evals-release-markers"));
  assert(html.includes("partial bucket"));
  assert(html.includes("No CI: too few sessions"));
  assertEquals(html.match(/tabindex="0"/g)!.length >= points.length, true);
  assert(html.includes("28 of 28 buckets reported; shaded bucket is partial"));
});

test("a series with only null estimates renders an empty, labelled chart", () => {
  const empty: EvalsSeriesPoint[] = [0, 1, 2].map((i) => ({
    bucket_start_ms: i * 86_400_000,
    estimate: null,
    ci: null,
    n_units: 0,
    partial: i === 2,
  }));
  assertEquals(seriesDomain(empty), [0, 1]);
  const html = renderToStaticMarkup(
    createElement(TimeSeriesBand, { points: empty, unit: "ratio", label: "Empty" }),
  );
  assert(html.includes("0 of 3 buckets reported"));
});

test("small multiples share one value scale only when asked", () => {
  const data = metricFixture(
    new URLSearchParams({ metric: "evals-cache/cache_hit_ratio", window: "28d", by: "provider" }),
  );
  const shared = renderToStaticMarkup(
    createElement(SmallMultiples, {
      series: data.series,
      unit: "ratio",
      sharedY: true,
      label: "By provider",
    }),
  );
  const own = renderToStaticMarkup(
    createElement(SmallMultiples, {
      series: data.series,
      unit: "ratio",
      sharedY: false,
      label: "By provider",
    }),
  );
  assertEquals(shared.match(/data-evals-stratum=/g)?.length, 4);
  assert(shared.includes('data-evals-shared-y="true"'));
  assert(own.includes('data-evals-shared-y="false"'));
  assert(shared !== own);
});

test("histogram, control, Pareto and sparkline render with nulls and partial data", () => {
  const quantile = metricFixture(new URLSearchParams({ metric: "evals-tools/tool_latency_p95" }));
  const hist = renderToStaticMarkup(
    createElement(HistogramEcdf, {
      distribution: quantile.distribution!,
      unit: "ms",
      label: "Latency",
      quantile: { q: 0.95, value: 4200 },
    }),
  );
  assert(hist.includes("p95"));
  const values = new Map(quantile.series[0]!.points.map((p) => [p.bucket_start_ms, p.estimate]));
  const control = renderToStaticMarkup(
    createElement(ControlChart, {
      control: quantile.control!,
      values,
      unit: "ms",
      label: "Control",
    }),
  );
  assert(control.includes(", signal"));
  const pareto = renderToStaticMarkup(
    createElement(ParetoBars, {
      rows: drilldownFixture(new URLSearchParams()).rows,
      unit: "ratio",
      label: "Drilldown",
    }),
  );
  assert(pareto.includes("shrunk not available (too few sessions)"));
  const spark = overviewFixture().domains[1]!.metrics[1]!.sparkline!;
  assert(sparklineLabel(spark, "ms").includes("last bucket partial"));
  assert(
    renderToStaticMarkup(createElement(Sparkline, { points: spark, unit: "ms" })).includes(
      "data-evals-sparkline",
    ),
  );
});
