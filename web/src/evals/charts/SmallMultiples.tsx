import { Box } from "@mui/material";
import type { EvalsReleaseMarker, EvalsSeries, EvalsUnit } from "../api/evalsApi";
import { Text } from "../../ui/primitives";
import { UI_WEIGHT, uiSize } from "../../ui/tokens/designTokens";
import { mergeDomains, type Domain } from "./scale";
import { seriesDomain, TimeSeriesBand } from "./TimeSeriesBand";

/** One small panel per stratum (top 8 plus "other"), with an optional
 * shared value scale so panels compare by position, not by axis labels. */
export function SmallMultiples({
  series,
  unit,
  markers = [],
  sharedY,
  compact = false,
  bucketMs = 86_400_000,
  label,
}: {
  series: readonly EvalsSeries[];
  unit: EvalsUnit;
  markers?: readonly EvalsReleaseMarker[];
  sharedY: boolean;
  compact?: boolean;
  bucketMs?: number;
  label: string;
}) {
  const shared: Domain | undefined = sharedY
    ? mergeDomains(series.map((s) => seriesDomain(s.points)))
    : undefined;
  return (
    <Box
      role="group"
      aria-label={label}
      data-evals-small-multiples
      data-evals-shared-y={sharedY ? "true" : "false"}
      sx={{
        display: "grid",
        gap: uiSize(12),
        gridTemplateColumns: compact ? "minmax(0,1fr)" : "repeat(auto-fill, minmax(280px, 1fr))",
        minWidth: 0,
      }}
    >
      {series.map((s) => {
        const name = s.stratum ?? "all";
        return (
          <Box key={name} data-evals-stratum={name} sx={{ minWidth: 0 }}>
            <Text role="caption" weight={UI_WEIGHT.strong}>
              {name}
            </Text>
            <TimeSeriesBand
              points={s.points}
              unit={unit}
              markers={markers}
              label={`${label}: ${name}`}
              compact
              bucketMs={bucketMs}
              height={150}
              {...(shared ? { yDomain: shared } : {})}
            />
          </Box>
        );
      })}
    </Box>
  );
}
