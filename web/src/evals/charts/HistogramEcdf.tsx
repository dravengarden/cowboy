import { Box } from "@mui/material";
import type { EvalsDistribution, EvalsUnit } from "../api/evalsApi";
import { formatCount, formatValue } from "../model";
import { useUiTokens } from "../../ui/primitives";
import {
  CHART_FONT,
  chartBox,
  ChartReadout,
  ChartSvg,
  useChartFocus,
  ValueAxis,
} from "./ChartParts";
import { linear } from "./scale";

export function bucketLabel(
  bucket: { lower: number; upper: number; count: number },
  unit: EvalsUnit,
  p: number | undefined,
): string {
  return `${formatValue(bucket.lower, unit)} to ${formatValue(bucket.upper, unit)}: ${formatCount(bucket.count)} events${p === undefined ? "" : `, ECDF ${Math.round(p * 1000) / 10}%`}`;
}

/** Log2 histogram bars (equal width per bucket) with the ECDF as a step
 * line on a 0–100% axis; an optional quantile estimate is marked. */
export function HistogramEcdf({
  distribution,
  unit,
  label,
  compact = false,
  quantile,
}: {
  distribution: EvalsDistribution;
  unit: EvalsUnit;
  label: string;
  compact?: boolean;
  quantile?: { q: number; value: number | null } | undefined;
}) {
  const tokens = useUiTokens();
  const focus = useChartFocus();
  const box = chartBox(compact);
  const buckets = distribution.buckets;
  const ecdf = new Map(distribution.ecdf.map((point) => [point.upper, point.p]));
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  const slot = (box.width - box.left - box.right) / Math.max(1, buckets.length);
  const y = linear([0, maxCount], [box.height - box.bottom, box.top]);
  const p = linear([0, 1], [box.height - box.bottom, box.top]);
  const step = buckets
    .map((bucket, index) => {
      const value = ecdf.get(bucket.upper);
      return value === undefined
        ? ""
        : `${index === 0 ? "M" : "L"}${(box.left + index * slot).toFixed(2)} ${p(value).toFixed(2)} H${(box.left + (index + 1) * slot).toFixed(2)}`;
    })
    .join(" ");
  const quantileIndex =
    quantile?.value == null
      ? -1
      : buckets.findIndex((b) => quantile.value! >= b.lower && quantile.value! < b.upper);
  return (
    <Box sx={{ minWidth: 0 }}>
      <ChartSvg box={box} label={label}>
        <ValueAxis box={box} domain={[0, 1]} unit="share" y={p} />
        {buckets.map((bucket, index) => {
          const text = bucketLabel(bucket, unit, ecdf.get(bucket.upper));
          return (
            <rect
              key={bucket.upper}
              tabIndex={0}
              role="img"
              aria-label={text}
              data-chart-mark
              x={box.left + index * slot + 1}
              y={y(bucket.count)}
              width={Math.max(1, slot - 2)}
              height={Math.max(0, box.height - box.bottom - y(bucket.count))}
              fill={tokens.chart.series2}
              opacity={0.75}
              onFocus={() => focus.setActive(text)}
              onBlur={focus.clear}
              onMouseEnter={() => focus.setActive(text)}
              onMouseLeave={focus.clear}
            >
              <title>{text}</title>
            </rect>
          );
        })}
        <path
          d={step}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          vectorEffect="non-scaling-stroke"
        />
        {quantileIndex >= 0 && quantile && (
          <g aria-hidden="true">
            <line
              x1={box.left + (quantileIndex + 0.5) * slot}
              x2={box.left + (quantileIndex + 0.5) * slot}
              y1={box.top}
              y2={box.height - box.bottom}
              stroke={tokens.chart.axis}
              strokeDasharray="4 3"
            />
            <text
              x={box.left + (quantileIndex + 0.5) * slot + 4}
              y={box.top + 10}
              fontSize={CHART_FONT}
              fill={tokens.text.secondary}
            >
              p{Math.round(quantile.q * 100)}
            </text>
          </g>
        )}
        {buckets.map((bucket, index) =>
          index % (compact ? 3 : 2) === 0 ? (
            <text
              key={`l${bucket.upper}`}
              aria-hidden="true"
              x={box.left + (index + 0.5) * slot}
              y={box.height - box.bottom + 15}
              textAnchor="middle"
              fontSize={CHART_FONT}
              fill={tokens.text.secondary}
            >
              {formatValue(bucket.upper, unit)}
            </text>
          ) : null,
        )}
      </ChartSvg>
      <ChartReadout
        text={focus.active}
        fallback={`${buckets.length} log2 buckets; bars are counts, the line is the cumulative share (right scale).`}
      />
    </Box>
  );
}
