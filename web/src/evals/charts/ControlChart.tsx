import { Box } from "@mui/material";
import type { EvalsControl, EvalsUnit } from "../api/evalsApi";
import { formatTimestamp, formatValue } from "../model";
import { useUiTokens } from "../../ui/primitives";
import {
  chartBox,
  ChartReadout,
  ChartSvg,
  FocusMark,
  TimeAxis,
  useChartFocus,
  ValueAxis,
} from "./ChartParts";
import { linear, linePaths, valueDomain } from "./scale";

const DAY = 86_400_000;

export function controlPointValue(
  point: EvalsControl["points"][number],
  values: ReadonlyMap<number, number | null>,
): number | null {
  return point.value ?? values.get(point.bucket_start_ms) ?? null;
}

/** Daily values against the baseline's center and limits. A point outside
 * the limits is marked "signal" in shape and text, never by colour alone. */
export function ControlChart({
  control,
  values,
  unit,
  label,
  compact = false,
}: {
  control: EvalsControl;
  values: ReadonlyMap<number, number | null>;
  unit: EvalsUnit;
  label: string;
  compact?: boolean;
}) {
  const tokens = useUiTokens();
  const focus = useChartFocus();
  const box = chartBox(compact);
  const points = control.points;
  if (points.length === 0) return null;
  const xDomain = [points[0]!.bucket_start_ms, points.at(-1)!.bucket_start_ms + DAY] as const;
  const x = linear(xDomain, [box.left, box.width - box.right]);
  const valued = points.map((p) => ({
    x: p.bucket_start_ms + DAY / 2,
    estimate: controlPointValue(p, values),
  }));
  const yd = valueDomain(valued, [control.center, ...points.flatMap((p) => [p.lcl, p.ucl])]);
  const y = linear(yd, [box.height - box.bottom, box.top]);
  const limit = (key: "lcl" | "ucl") =>
    points
      .map(
        (p, i) =>
          `${i === 0 ? "M" : "L"}${x(p.bucket_start_ms).toFixed(2)} ${y(p[key]).toFixed(2)} H${x(p.bucket_start_ms + DAY).toFixed(2)}`,
      )
      .join(" ");
  const signals = points.filter((p) => p.signal).length;
  return (
    <Box sx={{ minWidth: 0 }}>
      <ChartSvg box={box} label={label}>
        <ValueAxis box={box} domain={yd} unit={unit} y={y} />
        <TimeAxis box={box} domain={xDomain} x={x} compact={compact} />
        <line
          x1={box.left}
          x2={box.width - box.right}
          y1={y(control.center)}
          y2={y(control.center)}
          stroke={tokens.chart.axis}
          strokeWidth={1.4}
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={limit("ucl")}
          fill="none"
          stroke={tokens.chart.axis}
          strokeDasharray="5 3"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={limit("lcl")}
          fill="none"
          stroke={tokens.chart.axis}
          strokeDasharray="5 3"
          vectorEffect="non-scaling-stroke"
        />
        {linePaths(valued, x, y).map((d) => (
          <path
            key={d}
            d={d}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {points.map((point, index) => {
          const value = valued[index]!.estimate;
          if (value === null) return null;
          const text = `${formatTimestamp(point.bucket_start_ms).slice(0, 10)}: ${formatValue(value, unit)}, limits ${formatValue(point.lcl, unit)} to ${formatValue(point.ucl, unit)}${point.signal ? ", signal" : ""}`;
          return (
            <FocusMark
              key={point.bucket_start_ms}
              cx={x(point.bucket_start_ms + DAY / 2)}
              cy={y(value)}
              label={text}
              emphasis={point.signal}
              hollow={point.signal}
              onFocus={focus.setActive}
            />
          );
        })}
      </ChartSvg>
      <ChartReadout
        text={focus.active}
        fallback={`${control.method} limits from the baseline ${formatTimestamp(control.baseline.from_ms).slice(0, 10)} to ${formatTimestamp(control.baseline.to_ms).slice(0, 10)}; ${signals} signal ${signals === 1 ? "point" : "points"} (large rings).`}
      />
    </Box>
  );
}
