import { Box } from "@mui/material";
import type { EvalsDrilldownRow, EvalsUnit } from "../api/evalsApi";
import { formatCount, formatValue, intervalLabel, reasonLabel } from "../model";
import { useUiTokens } from "../../ui/primitives";
import { CHART_FONT, ChartReadout, ChartSvg, useChartFocus, type ChartBox } from "./ChartParts";
import { linear, valueDomain } from "./scale";

export function drilldownRowLabel(row: EvalsDrilldownRow, unit: EvalsUnit): string {
  const shrunk =
    row.shrunk === null
      ? `shrunk not available (${reasonLabel(row.shrunk_unavailable)})`
      : `shrunk ${formatValue(row.shrunk, unit)}`;
  const share =
    row.excess_share === null ? "" : `, ${Math.round(row.excess_share * 1000) / 10}% of excess`;
  return `${row.value}: raw ${formatValue(row.estimate, unit)} ${intervalLabel(row.ci, row.ci ? null : "insufficient_units", unit)}, ${shrunk}, ${formatCount(row.n_events)} events${share}`;
}

/** Strata in the server's order (excess share, then volume): raw estimate
 * bars with interval whiskers and the shrunk estimate as a diamond. */
export function ParetoBars({
  rows,
  unit,
  label,
  compact = false,
}: {
  rows: readonly EvalsDrilldownRow[];
  unit: EvalsUnit;
  label: string;
  compact?: boolean;
}) {
  const tokens = useUiTokens();
  const focus = useChartFocus();
  const rowHeight = 24;
  const labelWidth = compact ? 96 : 150;
  const shareWidth = compact ? 44 : 64;
  const box: ChartBox = {
    width: compact ? 360 : 680,
    height: rows.length * rowHeight + 24,
    left: labelWidth,
    right: shareWidth,
    top: 8,
    bottom: 16,
  };
  const domain = valueDomain(
    rows.map((r) => ({ x: 0, estimate: r.estimate, ci: r.ci })),
    [0, ...rows.flatMap((r) => (r.shrunk === null ? [] : [r.shrunk]))],
  );
  const x = linear([Math.min(0, domain[0]), domain[1]], [box.left, box.width - box.right]);
  return (
    <Box sx={{ minWidth: 0 }}>
      <ChartSvg box={box} label={label}>
        {rows.map((row, index) => {
          const top = box.top + index * rowHeight;
          const mid = top + rowHeight / 2;
          const text = drilldownRowLabel(row, unit);
          return (
            <g
              key={row.value}
              tabIndex={0}
              role="img"
              aria-label={text}
              data-chart-mark
              data-evals-drilldown-row={row.value}
              onFocus={() => focus.setActive(text)}
              onBlur={focus.clear}
              onMouseEnter={() => focus.setActive(text)}
              onMouseLeave={focus.clear}
            >
              <title>{text}</title>
              <text
                x={box.left - 6}
                y={mid + 3.5}
                textAnchor="end"
                fontSize={CHART_FONT}
                fill={tokens.text.primary}
              >
                {row.value.length > (compact ? 13 : 22)
                  ? `${row.value.slice(0, compact ? 12 : 21)}…`
                  : row.value}
              </text>
              {row.estimate !== null && (
                <rect
                  x={x(0)}
                  y={top + 5}
                  width={Math.max(1, x(row.estimate) - x(0))}
                  height={rowHeight - 10}
                  fill="currentColor"
                  opacity={0.55}
                />
              )}
              {row.ci && (
                <line
                  x1={x(row.ci[0])}
                  x2={x(row.ci[1])}
                  y1={mid}
                  y2={mid}
                  stroke={tokens.text.primary}
                  strokeWidth={1.4}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {row.shrunk !== null && (
                <path
                  d={`M${x(row.shrunk)} ${mid - 5} l5 5 l-5 5 l-5 -5 z`}
                  fill={tokens.chart.series3}
                  stroke={tokens.surface.panel}
                  strokeWidth={1}
                />
              )}
              <text
                x={box.width - 4}
                y={mid + 3.5}
                textAnchor="end"
                fontSize={CHART_FONT}
                fill={tokens.text.secondary}
              >
                {row.excess_share === null ? "—" : `${Math.round(row.excess_share * 100)}%`}
              </text>
            </g>
          );
        })}
      </ChartSvg>
      <ChartReadout
        text={focus.active}
        fallback="Bars are raw estimates with 95% intervals; diamonds are shrunk estimates; the right column is the share of the excess."
      />
    </Box>
  );
}
