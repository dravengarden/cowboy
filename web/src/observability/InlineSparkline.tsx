import { Box } from "@mui/material";
import type { TrendPoint } from "../api/observabilityApi";
import { useUiTokens } from "../ui/primitives";
import { uiSize } from "../ui/tokens/designTokens";

const WIDTH = 112;
const HEIGHT = 28;
const INSET = 3;

/** Missing/insufficient buckets are gaps, not zeroes or interpolated data.
 * Keep a dot for an isolated reading, including a genuinely zero bound. */
export function sparklineSeries(trend: readonly TrendPoint[]) {
  const reported = trend.flatMap((point) => (point[2] === null || point[1] < 20 ? [] : [point[2]]));
  const max = Math.max(1, ...reported);
  const points: { x: number; y: number }[] = [];
  const commands: string[] = [];
  let previous = false;
  for (const [index, [, sampleCount, bound]] of trend.entries()) {
    if (bound === null || sampleCount < 20) {
      previous = false;
      continue;
    }
    const x = INSET + (WIDTH - 2 * INSET) * (trend.length <= 1 ? 0.5 : index / (trend.length - 1));
    const y = HEIGHT - INSET - ((HEIGHT - 2 * INSET) * bound) / max;
    commands.push(`${previous ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`);
    points.push({ x, y });
    previous = true;
  }
  return {
    path: commands.join(" "),
    points,
    label: reported.length
      ? `p95 upper bounds, ${reported.length} of ${trend.length} buckets reported; min ${Math.min(...reported)} ms, max ${Math.max(...reported)} ms`
      : "No reported p95 trend",
  };
}

export function InlineSparkline({ trend = [] }: { trend?: readonly TrendPoint[] }) {
  const tokens = useUiTokens();
  const series = sparklineSeries(trend);
  // Static SVG by design: no animation, layout measurement, or interpolation.
  return (
    <Box
      component="svg"
      role="img"
      aria-label={series.label}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      sx={{
        display: "block",
        width: "100%",
        maxWidth: uiSize(144),
        height: uiSize(32),
        color: tokens.accent.fg,
        "@media (prefers-reduced-motion: reduce)": { animation: "none", transition: "none" },
      }}
    >
      <title>{series.label}</title>
      <path
        d={`M${INSET} ${HEIGHT - INSET} H${WIDTH - INSET}`}
        stroke={tokens.border.strong}
        strokeDasharray="2 3"
        fill="none"
      />
      <path
        d={series.path || undefined}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {series.points.map(({ x, y }) => (
        <circle key={x} cx={x} cy={y} r={1.8} fill="currentColor" />
      ))}
    </Box>
  );
}
