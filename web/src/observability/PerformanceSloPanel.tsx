import { Box } from "@mui/material";
import type { ReactNode } from "react";
import type {
  BudgetStatus,
  EngineFilter,
  ObservabilityOverview,
  SloRow,
  SurfaceFilter,
} from "../api/observabilityApi";
import { Notice, Stack, StatusBadge, Text, useUiTokens } from "../ui/primitives";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize, type UiTone } from "../ui/tokens/designTokens";
import { CopyPerfButton, FilterPills } from "./DashboardPrimitives";
import {
  completePerformance,
  ENGINE_OPTIONS,
  formatCount,
  formatRatio,
  formatUpper,
  reliablePercentiles,
  sloKey,
  SURFACE_OPTIONS,
  type performanceSummary,
} from "./dashboardModel";
import { InlineSparkline } from "./InlineSparkline";
import type { HandoffActions } from "./useObservabilityDashboard";

const STATUS: Record<BudgetStatus, { label: string; tone: UiTone }> = {
  pass: { label: "Pass", tone: "success" },
  warn: { label: "Warn", tone: "warning" },
  breach: { label: "Breach", tone: "error" },
  insufficient_samples: { label: "Insufficient samples", tone: "neutral" },
  incomplete: { label: "Incomplete", tone: "warning" },
  observed: { label: "Observed", tone: "neutral" },
};

type Summary = ReturnType<typeof performanceSummary>;

function Kpi({
  label,
  value,
  detail,
  tone = "primary",
}: {
  label: string;
  value: ReactNode;
  detail: string;
  tone?: "primary" | "success" | "warning" | "error" | "muted";
}) {
  const tokens = useUiTokens();
  return (
    <Stack
      gap="xs"
      sx={{
        p: uiSize(10),
        minWidth: 0,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.control}px`,
        bgcolor: tokens.surface.subtle,
      }}
    >
      <Text role="caption" tone="secondary">
        {label}
      </Text>
      <Text
        role="section"
        tone={tone}
        tabular
        sx={{ overflowWrap: "anywhere", fontSize: UI_TYPE.lg }}
      >
        {value}
      </Text>
      <Text role="micro" tone="secondary" sx={{ overflowWrap: "anywhere" }}>
        {detail}
      </Text>
    </Stack>
  );
}

function SummaryStrip({ report, summary }: { report: ObservabilityOverview; summary: Summary }) {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: "repeat(2,minmax(0,1fr))",
        gap: uiSize(6),
        "@container observability (min-width: 620px)": {
          gridTemplateColumns: "repeat(4,minmax(0,1fr))",
        },
      }}
    >
      <Kpi
        label="Pilot scope"
        value={
          <StatusBadge
            label={report.pilot.scope}
            tone={report.pilot.enabled ? "info" : "neutral"}
          />
        }
        detail={report.pilot.enabled ? "Collection enabled" : "Collection disabled"}
      />
      <Kpi
        label="Passing SLOs"
        value={summary.passing === null ? "—" : formatCount(summary.passing)}
        tone={summary.passing !== null && summary.passing > 0 ? "success" : "muted"}
        detail={summary.passing === null ? "No complete verdict" : "Shown cohorts only"}
      />
      <Kpi
        label="Warn / breach"
        value={`${summary.warnings} / ${summary.breaches}`}
        tone={summary.breaches ? "error" : summary.warnings ? "warning" : "primary"}
        detail={completePerformance(report) ? "Shown cohorts only" : "Reported · partial evidence"}
      />
      <Kpi
        label="Main-thread stall p95"
        value={summary.stall.value}
        detail={summary.stall.detail}
      />
    </Box>
  );
}

const rowLayout = {
  display: "grid",
  gridTemplateColumns: "repeat(2,minmax(0,1fr))",
  alignItems: "start",
  gap: uiSize(10),
  px: uiSize(10),
  py: uiSize(10),
  minWidth: 0,
  "@container observability (min-width: 620px)": {
    gridTemplateColumns:
      "minmax(0,2.1fr) minmax(0,1fr) minmax(0,1.1fr) minmax(0,1.15fr) minmax(0,1.25fr)",
    columnGap: uiSize(8),
  },
};

function Cell({
  label,
  children,
  identity = false,
}: {
  label: string;
  children: ReactNode;
  identity?: boolean;
}) {
  return (
    <Box
      role="cell"
      aria-label={label}
      sx={{
        minWidth: 0,
        overflowWrap: "anywhere",
        ...(identity
          ? {
              gridColumn: "1 / -1",
              "@container observability (min-width: 620px)": { gridColumn: "auto" },
            }
          : {}),
      }}
    >
      {children}
    </Box>
  );
}

function Reading({ label, value }: { label: string; value: string }) {
  return (
    <Stack gap="xs">
      <Text role="micro" tone="secondary">
        {label}
      </Text>
      <Text role="mono" tabular sx={{ fontSize: UI_TYPE.sm, overflowWrap: "anywhere" }}>
        {value}
      </Text>
    </Stack>
  );
}

function PercentileBounds({ row }: { row: SloRow }) {
  const reliable = reliablePercentiles(row);
  return (
    <Stack gap="xs">
      {(
        [
          ["p50", formatUpper(reliable ? row.p50_upper_ms : null)],
          [
            "p95",
            formatUpper(reliable ? row.p95_upper_ms : null, reliable && row.p95_overflow === true),
          ],
          ["p99", formatUpper(reliable ? row.p99_upper_ms : null)],
        ] as const
      ).map(([label, value]) => (
        <Stack key={label} direction="row" align="baseline" justify="space-between" gap="xs" wrap>
          <Text role="micro" tone="secondary">
            {label}
          </Text>
          <Text role="mono" tabular sx={{ fontSize: UI_TYPE.sm }}>
            {value}
          </Text>
        </Stack>
      ))}
    </Stack>
  );
}

function SloEvidenceRow({
  row,
  status,
  compact,
  handoff,
}: {
  row: SloRow;
  status: BudgetStatus;
  compact: boolean;
  handoff: HandoffActions;
}) {
  const tokens = useUiTokens();
  const verdict = STATUS[status];
  const needsHandoff = status !== "pass" && status !== "insufficient_samples";
  return (
    <Box
      role="row"
      data-slo-status={status}
      data-reported-status={row.budget_status}
      sx={{
        ...rowLayout,
        borderTop: `1px solid ${tokens.border.subtle}`,
      }}
    >
      <Cell label="Operation and population" identity>
        <Stack gap="xs">
          <Text role="body" weight={UI_WEIGHT.strong}>
            {row.operation}
          </Text>
          <Text role="caption" tone="secondary">
            {row.milestone}
          </Text>
          <Text role="micro" tone="secondary">
            {row.surface} · {row.engine} · {row.platform}
          </Text>
          <Text role="mono" sx={{ fontSize: UI_TYPE.xs }}>
            {row.build}
          </Text>
          <Text role="micro" tone="secondary">
            {row.source} · {row.outcome}
          </Text>
          {row.kind && <Text role="micro" tone="secondary">{row.kind} · {row.trigger}</Text>}
          {row.detector && <Text role="micro" tone="secondary">
            {row.detector} · {row.interaction} · mounted {row.mounted} · WS {row.ws_messages} · commits {row.react_commits} · stream {row.stream}
          </Text>}
        </Stack>
      </Cell>
      <Cell label="Samples and delivery coverage">
        <Stack gap="sm">
          <Reading label="Samples" value={formatCount(row.sample_count)} />
          <Reading label="Delivery" value={formatRatio(row.delivery_ratio)} />
          {row.coverage_status !== "valid" && (
            <Text role="micro" tone="warning">
              Coverage {row.coverage_status.replaceAll("_", " ")}
            </Text>
          )}
        </Stack>
      </Cell>
      <Cell label="Percentile upper bounds">
        <PercentileBounds row={row} />
      </Cell>
      <Cell label="Budget verdict and target">
        <Stack gap="sm" align="flex-start">
          <StatusBadge
            label={verdict.label}
            tone={verdict.tone}
            sx={{
              maxWidth: "100%",
              whiteSpace: "normal",
              height: "auto",
              py: uiSize(2),
            }}
          />
          {status !== row.budget_status && (
            <Text role="micro" tone="secondary">
              Reported: {STATUS[row.budget_status].label}
            </Text>
          )}
          <Reading label="p95 target" value={formatUpper(row.budget_target_ms)} />
        </Stack>
      </Cell>
      <Cell label="p95 trend and diagnostic handoff">
        <Stack gap="xs" align="flex-start">
          <Text role="micro" tone="secondary">
            p95 trend
          </Text>
          <InlineSparkline trend={row.trend ?? []} />
          {needsHandoff && (
            <CopyPerfButton
              target={{ kind: "slo", row, status }}
              handoff={handoff}
              compact={compact}
            />
          )}
        </Stack>
      </Cell>
    </Box>
  );
}

function SloTable({
  summary,
  compact,
  handoff,
}: {
  summary: Summary;
  compact: boolean;
  handoff: HandoffActions;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      role="table"
      aria-label="Frontend performance SLO cohorts"
      sx={{
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.panel}px`,
        minWidth: 0,
        bgcolor: tokens.surface.panel,
      }}
    >
      <Box
        role="row"
        sx={{
          ...rowLayout,
          display: "none",
          "@container observability (min-width: 620px)": {
            ...rowLayout["@container observability (min-width: 620px)"],
            display: "grid",
          },
          bgcolor: tokens.surface.subtle,
          borderRadius: `${UI_RADIUS.panel}px ${UI_RADIUS.panel}px 0 0`,
        }}
      >
        {["Operation / cohort", "Evidence", "Upper bounds", "Budget", "Trend / handoff"].map(
          (name) => (
            <Box key={name} role="columnheader" sx={{ minWidth: 0 }}>
              <Text role="micro" tone="secondary" weight={UI_WEIGHT.strong}>
                {name}
              </Text>
            </Box>
          ),
        )}
      </Box>
      {summary.rows.map(({ row, status }) => (
        <SloEvidenceRow
          key={sloKey(row)}
          row={row}
          status={status}
          compact={compact}
          handoff={handoff}
        />
      ))}
    </Box>
  );
}

/** Keep the population controls mounted through every read. A slow Controller
 * must not prevent the operator from changing both dimensions or hide focus. */
export function PerformanceSloPanel({
  report,
  summary,
  surface,
  engine,
  onSurface,
  onEngine,
  compact,
  handoff,
  fallback,
}: {
  report: ObservabilityOverview | null;
  summary: Summary | null;
  surface: SurfaceFilter;
  engine: EngineFilter;
  onSurface: (value: SurfaceFilter) => void;
  onEngine: (value: EngineFilter) => void;
  compact: boolean;
  handoff: HandoffActions;
  fallback?: ReactNode;
}) {
  return (
    <Stack gap="md">
      <Stack direction="row" wrap gap="md" align="flex-start">
        <FilterPills
          label="Surface"
          options={SURFACE_OPTIONS}
          value={surface}
          onChange={onSurface}
          compact={compact}
        />
        <FilterPills
          label="Engine"
          options={ENGINE_OPTIONS}
          value={engine}
          onChange={onEngine}
          compact={compact}
        />
      </Stack>
      {report && summary ? (
        <>
          <SummaryStrip report={report} summary={summary} />
          <Stack gap="xs">
            <Text role="caption" tone="secondary">
              {formatCount(summary.rows.length)} shown cohorts ·{" "}
              {formatCount(report.omitted_slo_rows)} omitted
            </Text>
            <Text role="micro" tone="secondary">
              Histogram upper bounds, not exact latencies. Delivery covers observed samples;
              unobserved page tails are unknown. Percentiles require valid coverage, ≥20 samples and
              ≥80% delivery.
            </Text>
          </Stack>
          {summary.rows.length === 0 ? (
            <Notice tone="neutral" title="No SLO evidence">
              No retained performance cohorts match this window and population.
            </Notice>
          ) : (
            <SloTable summary={summary} compact={compact} handoff={handoff} />
          )}
        </>
      ) : (
        fallback
      )}
    </Stack>
  );
}
