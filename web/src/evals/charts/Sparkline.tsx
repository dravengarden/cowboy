import { Box } from "@mui/material";
import type { EvalsReleaseMarker, EvalsSparkPoint, EvalsUnit } from "../api/evalsApi";
import { formatValue } from "../model";
import { useUiTokens } from "../../ui/primitives";
import { uiSize } from "../../ui/tokens/designTokens";
import { linear, linePaths, valueDomain } from "./scale";

const WIDTH = 120;
const HEIGHT = 30;
const INSET = 3;

export function sparklineLabel(points: readonly EvalsSparkPoint[], unit: EvalsUnit): string {
  const reported = points.filter((p) => p.estimate !== null);
  if (reported.length === 0) return "No reported trend";
  const values = reported.map((p) => p.estimate!);
  const partial = points.some((p) => p.partial) ? "; last bucket partial" : "";
  return `Trend, ${reported.length} of ${points.length} buckets reported; min ${formatValue(Math.min(...values), unit)}, max ${formatValue(Math.max(...values), unit)}${partial}`;
}

/** Static inline trend: gaps for missing buckets, a hollow partial bucket,
 * and release ticks along the bottom edge. */
export function Sparkline({
  points,
  unit,
  markers = [],
}: {
  points: readonly EvalsSparkPoint[];
  unit: EvalsUnit;
  markers?: readonly EvalsReleaseMarker[];
}) {
  const tokens = useUiTokens();
  const label = sparklineLabel(points, unit);
  if (points.length === 0) return null;
  const step =
    points.length > 1 ? points[1]!.bucket_start_ms - points[0]!.bucket_start_ms : 86_400_000;
  const xDomain = [points[0]!.bucket_start_ms, points.at(-1)!.bucket_start_ms + step] as const;
  const x = linear(xDomain, [INSET, WIDTH - INSET]);
  const y = linear(
    valueDomain(points.map((p) => ({ x: p.bucket_start_ms, estimate: p.estimate }))),
    [HEIGHT - INSET - 4, INSET],
  );
  const center = (ms: number) => ms + step / 2;
  const solid = points.map((p) => ({
    x: center(p.bucket_start_ms),
    estimate: p.partial ? null : p.estimate,
  }));
  const partial = points.filter((p) => p.partial && p.estimate !== null);
  return (
    <Box
      component="svg"
      role="img"
      aria-label={label}
      data-evals-sparkline
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      sx={{
        display: "block",
        width: uiSize(WIDTH),
        maxWidth: "100%",
        height: uiSize(HEIGHT),
        color: tokens.chart.series1,
      }}
    >
      <title>{label}</title>
      {markers
        .filter((m) => m.at_ms >= xDomain[0] && m.at_ms <= xDomain[1])
        .map((m) => (
          <line
            key={`${m.at_ms}-${m.component}`}
            x1={x(m.at_ms)}
            x2={x(m.at_ms)}
            y1={HEIGHT - 5}
            y2={HEIGHT}
            stroke={tokens.chart.axis}
            strokeWidth={1.2}
          />
        ))}
      {linePaths(solid, x, y).map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {partial.map((p) => (
        <circle
          key={p.bucket_start_ms}
          cx={x(center(p.bucket_start_ms))}
          cy={y(p.estimate!)}
          r={2}
          fill={tokens.surface.panel}
          stroke="currentColor"
          strokeWidth={1.2}
        />
      ))}
    </Box>
  );
}
