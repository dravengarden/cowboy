// Pure chart geometry. Missing estimates and intervals are gaps, never
// zeroes or interpolation; partial buckets stay distinguishable.
import type { EvalsInterval } from "../api/evalsApi";

export interface ChartPoint {
  x: number;
  estimate: number | null;
  ci?: EvalsInterval | undefined;
  partial?: boolean | undefined;
}

export type Domain = readonly [number, number];

/** Value extent over estimates and any intervals, padded; [0, 1] when empty. */
export function valueDomain(points: readonly ChartPoint[], extra: readonly number[] = []): Domain {
  const values: number[] = extra.filter(Number.isFinite);
  for (const point of points) {
    if (point.estimate !== null && Number.isFinite(point.estimate)) values.push(point.estimate);
    if (point.ci) values.push(point.ci[0], point.ci[1]);
  }
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return [0, 1];
  let low = Math.min(...finite);
  let high = Math.max(...finite);
  if (low === high) {
    const pad = low === 0 ? 1 : Math.abs(low) * 0.1;
    return [low - pad, high + pad];
  }
  const pad = (high - low) * 0.08;
  low -= pad;
  high += pad;
  return [low, high];
}

export function mergeDomains(domains: readonly Domain[]): Domain {
  if (domains.length === 0) return [0, 1];
  return [Math.min(...domains.map((d) => d[0])), Math.max(...domains.map((d) => d[1]))];
}

export function linear(
  domain: Domain,
  range: readonly [number, number],
): (value: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  return (value) => r0 + ((value - d0) / span) * (r1 - r0);
}

/** About `count` round ticks inside the domain. */
export function niceTicks(domain: Domain, count = 4): number[] {
  const [low, high] = domain;
  const span = high - low;
  if (!(span > 0) || !Number.isFinite(span)) return [low];
  const raw = span / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high + step * 1e-9; tick += step)
    ticks.push(Number(tick.toPrecision(12)));
  return ticks;
}

function fixed(value: number): string {
  return value.toFixed(2);
}

/** Line segments through consecutive non-null estimates. */
export function linePaths(
  points: readonly ChartPoint[],
  x: (value: number) => number,
  y: (value: number) => number,
): string[] {
  const paths: string[] = [];
  let current: string[] = [];
  for (const point of points) {
    if (point.estimate === null || !Number.isFinite(point.estimate)) {
      if (current.length > 0) paths.push(current.join(" "));
      current = [];
      continue;
    }
    current.push(
      `${current.length === 0 ? "M" : "L"}${fixed(x(point.x))} ${fixed(y(point.estimate))}`,
    );
  }
  if (current.length > 0) paths.push(current.join(" "));
  return paths;
}

/** Closed band polygons over runs of consecutive points with an interval.
 * A single isolated interval is drawn as a whisker by the caller instead. */
export function bandPaths(
  points: readonly ChartPoint[],
  x: (value: number) => number,
  y: (value: number) => number,
): string[] {
  const runs: ChartPoint[][] = [];
  let run: ChartPoint[] = [];
  for (const point of points) {
    if (point.ci) run.push(point);
    else {
      if (run.length > 1) runs.push(run);
      run = [];
    }
  }
  if (run.length > 1) runs.push(run);
  return runs.map((segment) => {
    const upper = segment.map(
      (p, i) => `${i === 0 ? "M" : "L"}${fixed(x(p.x))} ${fixed(y(p.ci![1]))}`,
    );
    const lower = [...segment].reverse().map((p) => `L${fixed(x(p.x))} ${fixed(y(p.ci![0]))}`);
    return `${upper.join(" ")} ${lower.join(" ")} Z`;
  });
}

/** Points whose interval is not part of a band (isolated), drawn as whiskers. */
export function isolatedIntervals(points: readonly ChartPoint[]): ChartPoint[] {
  return points.filter(
    (point, index) => point.ci && !points[index - 1]?.ci && !points[index + 1]?.ci,
  );
}

/** Time ticks at whole UTC days (or hours for short spans). */
export function timeTicks(domain: Domain, count = 5): number[] {
  const [low, high] = domain;
  const span = high - low;
  if (!(span > 0)) return [low];
  const steps = [
    3_600_000,
    6 * 3_600_000,
    12 * 3_600_000,
    86_400_000,
    2 * 86_400_000,
    7 * 86_400_000,
    14 * 86_400_000,
    30 * 86_400_000,
  ];
  const step = steps.find((candidate) => span / candidate <= count) ?? steps.at(-1)!;
  const ticks: number[] = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high; tick += step) ticks.push(tick);
  return ticks;
}

export function timeTickLabel(ms: number, step: number): string {
  const iso = new Date(ms).toISOString();
  return step < 86_400_000 ? `${iso.slice(5, 10)} ${iso.slice(11, 13)}h` : iso.slice(5, 10);
}
