// The read-only Evals workspace: Scorecard, Metric explorer and Data health.
// Desktop shows it as a singleton workspace tab; Mobile as a Settings route.
import { RefreshRounded } from "@mui/icons-material";
import { Box, Tab, Tabs } from "@mui/material";
import { useId } from "react";
import { DataHealthSection } from "./DataHealthSection";
import type { EvalsSection } from "./deepLink";
import { MetricExplorerSection } from "./MetricExplorerSection";
import { ScorecardSection } from "./ScorecardSection";
import type { EvalsWorkspaceController } from "./useEvalsWorkspace";
import { Action, Notice, Stack, Text, useUiTokens } from "../ui/primitives";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";

const SECTIONS: readonly { value: EvalsSection; label: string }[] = [
  { value: "scorecard", label: "Scorecard" },
  { value: "explorer", label: "Metric explorer" },
  { value: "health", label: "Data health" },
];

function SectionTabs({
  id,
  section,
  onSection,
  compact,
}: {
  id: string;
  section: EvalsSection;
  onSection: (section: EvalsSection) => void;
  compact: boolean;
}) {
  const tokens = useUiTokens();
  return (
    <Tabs
      value={section}
      onChange={(_event, value: EvalsSection) => onSection(value)}
      aria-label="Evals sections"
      variant="fullWidth"
      sx={{
        minHeight: 0,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.panel}px`,
        bgcolor: tokens.surface.subtle,
        "& .MuiTabs-list": {
          display: "grid",
          gridTemplateColumns: "repeat(3,minmax(0,1fr))",
          gap: uiSize(3),
          p: uiSize(3),
        },
        "& .MuiTabs-indicator": { display: "none" },
        "& .MuiTab-root": {
          minWidth: 0,
          minHeight: compact ? 44 : uiSize(32),
          px: uiSize(6),
          py: uiSize(4),
          borderRadius: `${UI_RADIUS.control}px`,
          textTransform: "none",
          fontSize: UI_TYPE.md,
          fontWeight: UI_WEIGHT.medium,
          color: tokens.text.secondary,
          "&.Mui-selected": {
            color: tokens.accent.fg,
            bgcolor: tokens.accent.softBg,
            fontWeight: UI_WEIGHT.strong,
          },
          "&.Mui-focusVisible": { outline: `2px solid ${tokens.border.focus}`, outlineOffset: -2 },
        },
      }}
    >
      {SECTIONS.map(({ value, label }) => (
        <Tab
          key={value}
          value={value}
          label={label}
          id={`${id}-tab-${value}`}
          aria-controls={`${id}-panel`}
        />
      ))}
    </Tabs>
  );
}

function SectionBody({ c, compact }: { c: EvalsWorkspaceController; compact: boolean }) {
  const { state, actions, frame } = c;
  switch (state.section) {
    case "scorecard":
      return (
        <ScorecardSection
          overview={c.overview}
          query={c.overviewQuery}
          strata={c.registry.status === "ready" ? c.registry.data.strata : null}
          window={state.window}
          filters={state.filters}
          compact={compact}
          frame={frame}
          onWindow={actions.setWindow}
          onToggleFilter={actions.toggleFilter}
          onOpenMetric={actions.openMetric}
        />
      );
    case "explorer": {
      const metrics =
        c.overview.status === "ready"
          ? c.overview.data.domains.flatMap((d) =>
              d.metrics.map((m) => ({ id: m.metric, title: m.title ?? m.metric })),
            )
          : c.registry.status === "ready"
            ? c.registry.data.metrics
                .filter((m) => m.lifecycle !== "retired")
                .map((m) => ({ id: m.id, title: m.title }))
            : [];
      const e = c.explorer;
      return (
        <MetricExplorerSection
          state={state}
          metrics={metrics}
          decl={c.decl}
          metric={e.metric}
          metricQuery={e.metricQuery}
          dim={e.dim}
          drilldown={e.drilldown}
          drilldownQuery={e.drilldownQuery}
          compare={e.compare}
          compareQuery={e.compareQuery}
          exemplars={e.exemplars}
          exemplarsQuery={e.exemplarsQuery}
          compact={compact}
          frame={frame}
          onOpenMetric={actions.openMetric}
          onWindow={actions.setWindow}
          onGranularity={actions.setGranularity}
          onBy={actions.setBy}
          onSharedY={actions.setSharedY}
          onDim={actions.setDim}
          onCompare={actions.setCompare}
          onOpenSession={actions.openSession}
        />
      );
    }
    case "health":
      return <DataHealthSection health={c.health} compact={compact} frame={frame} />;
  }
}

export function EvalsWorkspace({
  controller: c,
  compact = false,
}: {
  controller: EvalsWorkspaceController;
  compact?: boolean;
}) {
  const id = useId();
  const loading = [c.overview, c.health, c.explorer.metric].some(
    (read) => read.status === "loading",
  );
  return (
    <Box
      data-evals-workspace
      data-evals-active-section={c.state.section}
      data-evals-hidden={c.hidden ? "true" : undefined}
      sx={{ minWidth: 0, containerType: "inline-size", overflowWrap: "anywhere" }}
    >
      <Stack gap="md">
        <Stack direction="row" align="center" justify="space-between" gap="sm" wrap>
          <Stack gap={0} sx={{ minWidth: 0 }}>
            <Text role="title" as="h2">
              Evals
            </Text>
            <Text role="micro" tone="secondary">
              Read-only · observational monitoring of Matrix behaviour
            </Text>
          </Stack>
          <Action
            variant="secondary"
            density={compact ? "touch" : "comfortable"}
            icon={<RefreshRounded />}
            pending={loading}
            onClick={c.actions.refresh}
            ariaLabel="Refresh Evals"
          >
            Refresh
          </Action>
        </Stack>
        {c.hidden ? (
          <Notice tone="neutral" title="Evals is off">
            This Controller runs with evals mode off, so there is nothing to show. The workspace
            stays read-only.
          </Notice>
        ) : (
          <>
            <SectionTabs
              id={id}
              section={c.state.section}
              onSection={c.actions.setSection}
              compact={compact}
            />
            <Box
              role="tabpanel"
              id={`${id}-panel`}
              aria-labelledby={`${id}-tab-${c.state.section}`}
              sx={{ minWidth: 0 }}
            >
              <SectionBody c={c} compact={compact} />
            </Box>
          </>
        )}
      </Stack>
    </Box>
  );
}
