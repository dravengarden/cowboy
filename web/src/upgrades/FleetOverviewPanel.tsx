import type { MachineRow, UpgradeOverview } from "../api/upgradesApi";
import { Action, Notice, Stack, StatusBadge, StatusGlyph, Text } from "../ui/primitives";
import {
  CopyUpgradeButton,
  CountCard,
  EvidenceSection,
  Fact,
  UpgradeCard,
  UpgradeGrid,
  upgradeActionSx,
  type HandoffProps,
} from "./UpgradesPrimitives";
import { humanLabel, machineAttention, machineMatches, type UpgradeFilters } from "./upgradesModel";

function FleetCounts({ report }: { report: UpgradeOverview }) {
  const { summary, service } = report;
  const coverage = service.catalog_coverage;
  return (
    <UpgradeGrid columns={4}>
      <CountCard
        label="Service release"
        value={service.component_release}
        detail={
          <>
            Controller {service.controller_version} · Catalog {coverage.covered}/{coverage.expected}{" "}
            covered · {coverage.ready}/{coverage.total} ready
          </>
        }
      />
      <CountCard
        label="Fleet connectivity"
        value={`${summary.machines_online} / ${summary.machines_total}`}
        detail="Machines online"
      />
      <CountCard
        label="Actionable drift"
        value={summary.plugins_outdated + summary.components_attention}
        detail={`${summary.plugins_outdated} Plugin updates · ${summary.components_attention} runtime attention · ${summary.plugins_missing} missing · ${summary.plugins_extra} extra`}
      />
      <CountCard
        label="Blocked & attention"
        value={summary.blocked + summary.operations_attention}
        detail={`${summary.blocked} blocked · ${summary.operations_attention} operation / fence attention · ${summary.draining} draining · ${summary.trailing_sessions} trailing sessions`}
      />
    </UpgradeGrid>
  );
}

function MachineSummaryCard({
  machine,
  report,
  onInspect,
  handoff,
  compact,
}: HandoffProps & {
  machine: MachineRow;
  report: UpgradeOverview;
  onInspect: (machineId: string, destination: "plugins" | "runtime") => void;
}) {
  const s = machine.summary;
  const trailing = report.trailing_sessions.items.filter(
    (row) => row.machine_id === machine.id,
  ).length;
  const sdk = machine.plugin_sdk;
  const counts = [
    { count: s.plugins_outdated, label: "outdated", tone: "warning" },
    { count: s.plugins_missing, label: "missing", tone: "warning" },
    { count: s.plugins_extra, label: "extra", tone: "warning" },
    { count: s.components_attention, label: "runtime attention", tone: "warning" },
    { count: s.blocked, label: "blocked", tone: "error" },
    { count: s.requires_reconciliation, label: "fenced", tone: "error" },
    { count: s.draining, label: "draining", tone: "accent" },
    { count: trailing, label: "trailing", tone: "neutral" },
  ] as const;
  return (
    <div data-upgrade-machine={machine.id}>
      <UpgradeCard>
        <Stack direction="row" gap="sm" align="center" justify="space-between" wrap>
          <Stack direction="row" gap="xs" align="center">
            <StatusGlyph
              status={machine.connected ? "done" : "detached"}
              label={machine.connected ? "Connected" : "Disconnected"}
            />
            <Text role="section" as="h4" sx={{ m: 0 }}>
              {machine.display_name}
            </Text>
          </Stack>
          <StatusBadge
            label={humanLabel(machine.status)}
            tone={machine.connected ? "success" : "warning"}
          />
        </Stack>
        <Text role="caption" tone="secondary">
          {machine.platform} · {machine.architecture}
          {machine.local ? " · Local" : ""}
        </Text>
        <Stack direction="row" wrap gap="xs">
          <StatusBadge
            label={machine.plugin_lifecycle === "managed" ? "Service-managed" : "Manual"}
            tone="neutral"
          />
          <StatusBadge label={`${machine.active_sessions} active sessions`} />
          {counts
            .filter(({ count }) => count > 0)
            .map(({ count, label, tone }) => (
              <StatusBadge key={label} label={`${count} ${label}`} tone={tone} />
            ))}
        </Stack>
        <Fact label="Active ACP generation" mono>
          {machine.active_acp_generation ?? "Not reported"}
        </Fact>
        <Fact label="Plugin SDK / supported schemas">
          {sdk ? (
            <>
              {sdk.plugin_sdk_version} · Manifest {sdk.manifest_schema.join("–")} · Package{" "}
              {sdk.package_schema.join("–")} · Release {sdk.release_schema.join("–")}
            </>
          ) : (
            "Not reported"
          )}
        </Fact>
        <Stack direction="row" wrap gap="xs">
          <Action
            density={compact ? "touch" : "comfortable"}
            variant="secondary"
            sx={upgradeActionSx(compact)}
            onClick={() => onInspect(machine.id, "plugins")}
          >
            Inspect Plugins
          </Action>
          <Action
            density={compact ? "touch" : "comfortable"}
            variant="secondary"
            sx={upgradeActionSx(compact)}
            onClick={() => onInspect(machine.id, "runtime")}
          >
            Inspect Runtime
          </Action>
        </Stack>
        <CopyUpgradeButton
          target={{ kind: "machine", machineId: machine.id }}
          handoff={handoff}
          compact={compact}
        />
      </UpgradeCard>
    </div>
  );
}

export function FleetOverviewPanel({
  report,
  filters,
  onInspect,
  handoff,
  compact,
}: HandoffProps & {
  report: UpgradeOverview;
  filters: UpgradeFilters;
  onInspect: (machineId: string, destination: "plugins" | "runtime") => void;
}) {
  const machines = report.machines.filter(
    (machine) =>
      machineMatches(filters, machine.id) &&
      (filters.status === "all" || machineAttention(report, machine)),
  );
  return (
    <Stack gap="md">
      <Text role="caption" tone="secondary">
        Fleet totals (before filters)
      </Text>
      <FleetCounts report={report} />
      <EvidenceSection title="Machines">
        {machines.length === 0 ? (
          <Notice tone="neutral" compact>
            No Machines match the current filters.
          </Notice>
        ) : (
          <UpgradeGrid>
            {machines.map((machine) => (
              <MachineSummaryCard
                key={machine.id}
                machine={machine}
                report={report}
                onInspect={onInspect}
                handoff={handoff}
                compact={compact}
              />
            ))}
          </UpgradeGrid>
        )}
      </EvidenceSection>
    </Stack>
  );
}
