import { Box } from "@mui/material";
import type { EvalsHealth } from "./api/evalsApi";
import { ChartFrame, DataTable, type FrameActions } from "./ChartFrame";
import { ReadGate } from "./EvalsPrimitives";
import {
  formatBytes,
  formatCount,
  formatDay,
  formatDuration,
  formatTimestamp,
  healthTables,
} from "./model";
import type { EvalsRead } from "./useEvalsWorkspace";
import { Notice, Stack, Text } from "../ui/primitives";

export interface DataHealthSectionProps {
  health: EvalsRead<EvalsHealth>;
  compact: boolean;
  frame: FrameActions;
}

function Facts({ items }: { items: readonly [string, string][] }) {
  return (
    <Box
      component="dl"
      sx={{
        m: 0,
        display: "grid",
        gridTemplateColumns: "max-content minmax(0,1fr)",
        columnGap: 2,
        rowGap: 0.5,
      }}
    >
      {items.map(([term, value]) => (
        <Box key={term} sx={{ display: "contents" }}>
          <Box component="dt">
            <Text role="caption" tone="secondary">
              {term}
            </Text>
          </Box>
          <Box component="dd" sx={{ m: 0 }}>
            <Text role="caption" tabular>
              {value}
            </Text>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

interface FrameProps {
  health: EvalsHealth;
  frame: FrameActions;
  compact: boolean;
}

function RollupsFrame({ health, frame, compact }: FrameProps) {
  const source = { read: "health" as const, query: {}, resolved: health.resolved_query };
  const tables = healthTables(health);
  const rollups = health.rollups;
  const sessionTier = rollups?.session_daily;
  return (
    <ChartFrame
      id="health-rollups"
      title="Rollups and session-tier coverage"
      source={source}
      actions={frame}
      csv={tables.coverage}
      compact={compact}
    >
      {rollups ? (
        <Stack gap="sm">
          <Facts
            items={[
              ["Complete through", formatTimestamp(rollups.complete_through_ms)],
              ["Dirty hours", formatCount(rollups.dirty_hours)],
              ["Backfill pending days", formatCount(sessionTier?.pending_days)],
              ["Late facts", formatCount(sessionTier?.late_facts)],
              ["Excluded facts (no session identity)", formatCount(sessionTier?.excluded_facts)],
            ]}
          />
          <DataTable
            caption="Session-tier coverage"
            header={["Family", "From", "To"]}
            rows={(sessionTier?.covered ?? []).map((c) => [
              c.family,
              formatDay(c.from_day_ms),
              formatDay(c.to_day_ms),
            ])}
          />
        </Stack>
      ) : (
        <Text role="caption" tone="secondary">
          This Controller does not report rollup completeness yet.
        </Text>
      )}
    </ChartFrame>
  );
}

function RegistryFrame({ health, frame, compact }: FrameProps) {
  const source = { read: "health" as const, query: {}, resolved: health.resolved_query };
  return (
    <ChartFrame
      id="health-registry"
      title="Registry"
      source={source}
      actions={frame}
      compact={compact}
    >
      {health.registry ? (
        <Stack gap="sm">
          <Text role="micro" tone="secondary" tabular>
            Digest {health.registry.digest}
          </Text>
          <DataTable
            caption="Active packs"
            header={["Pack", "Version", "Generation"]}
            rows={health.registry.packs.map((pack) => [
              pack.id,
              String(pack.version),
              pack.generation_digest.slice(0, 19),
            ])}
          />
          {health.registry.rejected.length > 0 && (
            <DataTable
              caption="Rejected packs"
              header={["Pack", "Version", "Reason"]}
              rows={health.registry.rejected.map((pack) => [
                pack.id,
                String(pack.version),
                pack.error,
              ])}
            />
          )}
        </Stack>
      ) : (
        <Text role="caption" tone="secondary">
          This Controller does not report a metric registry yet.
        </Text>
      )}
    </ChartFrame>
  );
}

function HealthBody({ health, props }: { health: EvalsHealth; props: DataHealthSectionProps }) {
  const tables = healthTables(health);
  const source = { read: "health" as const, query: {}, resolved: health.resolved_query };
  const frame = props.frame;
  const compact = props.compact;
  return (
    <Stack gap="md">
      {health.mode === "off" && (
        <Notice tone="neutral" compact title="Evals is off">
          The ledger is not written while evals mode is off.
        </Notice>
      )}
      <ChartFrame
        id="health-ledger"
        title="Ledger and capture"
        source={source}
        actions={frame}
        compact={compact}
      >
        <Facts
          items={[
            ["Mode", health.mode],
            ["Backend", health.ledger.backend],
            ["Rows", formatCount(health.ledger.rows)],
            [
              "Size",
              health.ledger.bytes === null ? "not reported" : formatBytes(health.ledger.bytes),
            ],
            [
              "Captured (24 h / total)",
              `${formatCount(health.capture.emitted_24h)} / ${formatCount(health.capture.emitted_total)}`,
            ],
            [
              "Dropped (24 h / total)",
              `${formatCount(health.capture.dropped_24h)} / ${formatCount(health.capture.dropped_total)}`,
            ],
          ]}
        />
      </ChartFrame>
      <ChartFrame
        id="health-lanes"
        title="Lanes, last 24 h"
        source={source}
        actions={frame}
        csv={tables.lanes}
        compact={compact}
      >
        {(health.lanes_24h ?? []).length === 0 ? (
          <Text role="caption" tone="secondary">
            This Controller does not report per-lane counts.
          </Text>
        ) : (
          <DataTable
            caption="Lanes"
            header={["Lane", "Family", "Emitted", "Dropped", "Lag p95"]}
            numeric={[2, 3, 4]}
            rows={(health.lanes_24h ?? []).map((lane) => [
              lane.lane,
              lane.family ?? "installation",
              formatCount(lane.emitted),
              formatCount(lane.dropped),
              formatDuration(lane.lag_ms_p95),
            ])}
          />
        )}
      </ChartFrame>
      <ChartFrame
        id="health-projectors"
        title="Projectors"
        source={source}
        actions={frame}
        csv={tables.projectors}
        compact={compact}
      >
        <DataTable
          caption="Projector cursors"
          header={["Family", "Cursor age", "Rows projected", "Last error"]}
          numeric={[1, 2]}
          rows={health.projectors.map((p) => [
            p.family,
            formatDuration(p.cursor_age_ms),
            formatCount(p.rows_projected),
            p.last_error_code ?? "—",
          ])}
        />
      </ChartFrame>
      <RollupsFrame health={health} frame={frame} compact={compact} />
      <RegistryFrame health={health} frame={frame} compact={compact} />
      <ChartFrame
        id="health-facts"
        title="Facts per family, last 24 h"
        source={source}
        actions={frame}
        csv={tables.facts}
        compact={compact}
      >
        <DataTable
          caption="Facts per family"
          header={["Family", "Rows", "Schema version"]}
          numeric={[1, 2]}
          rows={tables.facts.rows.map((row) => [
            String(row[0]),
            formatCount(row[1] as number),
            row[2] === null ? "—" : String(row[2]),
          ])}
        />
      </ChartFrame>
    </Stack>
  );
}

export function DataHealthSection(props: DataHealthSectionProps) {
  return (
    <Box data-evals-section="health" sx={{ minWidth: 0 }}>
      <ReadGate read={props.health} what="data health">
        {(health) => <HealthBody health={health} props={props} />}
      </ReadGate>
    </Box>
  );
}
