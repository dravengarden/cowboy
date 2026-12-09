import type {
  ComponentRow,
  MachineRow,
  TrailingSession,
  UpgradeOverview,
} from "../api/upgradesApi";
import { Notice, Stack, StatusBadge, Text } from "../ui/primitives";
import {
  CopyUpgradeButton,
  EvidenceSection,
  Fact,
  ReadingBadge,
  UpgradeCard,
  UpgradeGrid,
  type HandoffProps,
} from "./UpgradesPrimitives";
import {
  componentName,
  componentStatus,
  formatTime,
  machineMatches,
  machineName,
  sessionStatus,
  type UpgradeFilters,
  type WebBundleStatus,
} from "./upgradesModel";

function RuntimeComponentCard({
  machine,
  row,
  handoff,
  compact,
}: HandoffProps & { machine: MachineRow; row: ComponentRow }) {
  return (
    <div data-upgrade-component={row.id.kind} data-machine-id={machine.id}>
      <UpgradeCard>
        <Stack direction="row" align="center" justify="space-between" wrap gap="xs">
          <Text role="section">{componentName(row.id)}</Text>
          <ReadingBadge status={componentStatus(row)} />
        </Stack>
        <Stack direction="row" wrap gap="xs">
          <StatusBadge label={`${row.active_leases} active leases`} />
          {row.convergence && row.state !== "active" && (
            <Text role="caption" tone={row.state === "failed" ? "error" : "secondary"}>
              Reported state: {row.state.replaceAll("_", " ")}
            </Text>
          )}
        </Stack>
        <Fact label="Installed version" mono>
          {row.version || "Not installed"}
        </Fact>
        <Fact label="Generation" mono>
          {row.generation || "Not reported"}
        </Fact>
        {row.digest && (
          <Fact label="Digest" mono>
            {row.digest}
          </Fact>
        )}
        {row.rollback_generation && (
          <Fact label="Rollback generation" mono>
            {row.rollback_generation}
          </Fact>
        )}
        {row.update && (
          <Fact label="Release observation">
            {row.update.latest_version} · {row.update.source} ·{" "}
            {formatTime(row.update.checked_at_ms)}
          </Fact>
        )}
        {row.convergence && (
          <Stack gap="xs">
            {row.convergence.detail && (
              <Text role="caption" tone="secondary">
                {row.convergence.detail}
              </Text>
            )}
            <Text role="caption" tone="secondary">
              {row.convergence.attempts} attempts
              {row.convergence.next_attempt_at_ms !== undefined
                ? ` · Next: ${formatTime(row.convergence.next_attempt_at_ms)}`
                : ""}
            </Text>
          </Stack>
        )}
        {row.attention && (
          <CopyUpgradeButton
            target={{ kind: "component", machineId: machine.id, component: row.id }}
            handoff={handoff}
            compact={compact}
          />
        )}
      </UpgradeCard>
    </div>
  );
}

function TrailingSessionCard({
  report,
  row,
  handoff,
  compact,
}: HandoffProps & { report: UpgradeOverview; row: TrailingSession }) {
  return (
    <div data-trailing-session={row.session_id}>
      <UpgradeCard>
        <Stack direction="row" align="center" justify="space-between" wrap gap="xs">
          <Text role="section">{row.title || row.session_id}</Text>
          <ReadingBadge status={sessionStatus(row)} />
        </Stack>
        <Text role="caption" tone="secondary">
          {machineName(report, row.machine_id)} · {row.provider}
        </Text>
        <Text role="mono">
          {row.from_version} → {row.to_version}
        </Text>
        <Stack direction="row" wrap gap="xs">
          {row.when_idle && <StatusBadge label="When idle" tone="neutral" />}
          {row.on_open && <StatusBadge label="On open" tone="neutral" />}
        </Stack>
        <CopyUpgradeButton
          target={{
            kind: "session",
            machineId: row.machine_id,
            sessionId: row.session_id,
            provider: row.provider,
          }}
          handoff={handoff}
          compact={compact}
        />
      </UpgradeCard>
    </div>
  );
}

function WebClientBundle({ status }: { status: WebBundleStatus }) {
  const workerLabel: Record<WebBundleStatus["worker"], string> = {
    checking: "Reading service worker",
    unsupported: "Service worker unavailable",
    uncontrolled: "No controlling service worker",
    unknown: "Service worker status unavailable",
    active: "Service worker active",
    installing: "Service worker installing",
    waiting: "Service worker waiting",
  };
  return (
    <EvidenceSection title="Web Client Bundle">
      <UpgradeCard>
        <Stack direction="row" wrap gap="xs" align="center">
          <StatusBadge label={workerLabel[status.worker]} tone="neutral" />
          {status.availableVersion && <StatusBadge label="New bundle detected" tone="warning" />}
        </Stack>
        <Fact label="Loaded bundle" mono>
          {status.loadedVersion ?? "Not reported"}
        </Fact>
        <Fact label="Available bundle" mono>
          {status.availableVersion ?? "No newer bundle reported"}
        </Fact>
        <Text role="caption" tone="secondary">
          Reload policy:{" "}
          {status.reloadMode === "automatic"
            ? `Automatic · ${status.countdownSecs}s countdown`
            : "Manual"}
          . Change browser reload timing in Appearance &amp; Reading. This card does not download or
          apply updates.
        </Text>
      </UpgradeCard>
    </EvidenceSection>
  );
}

export function RuntimeWorkersPanel({
  report,
  filters,
  webBundle,
  handoff,
  compact,
}: HandoffProps & {
  report: UpgradeOverview;
  filters: UpgradeFilters;
  webBundle: WebBundleStatus;
}) {
  // Superseded inventory is excluded by the Rust projection. Provider CLI or
  // adapter entries still present here are non-superseded legacy slots.
  const runtime = report.machines
    .filter((machine) => machineMatches(filters, machine.id))
    .map((machine) => ({
      machine,
      rows: machine.components.filter((row) => filters.status === "all" || row.attention),
    }))
    .filter(({ rows }) => rows.length > 0);
  const trailing = report.trailing_sessions.items.filter((row) =>
    machineMatches(filters, row.machine_id),
  );
  return (
    <Stack gap="md">
      <EvidenceSection title="Machine runtime components">
        {runtime.length === 0 && (
          <Notice tone="neutral" compact>
            No runtime components match the current filters.
          </Notice>
        )}
        {runtime.map(({ machine, rows }) => (
          <Stack gap="sm" key={machine.id}>
            <Text role="section">{machine.display_name}</Text>
            <UpgradeGrid>
              {rows.map((row) => (
                <RuntimeComponentCard
                  key={JSON.stringify(row.id)}
                  machine={machine}
                  row={row}
                  handoff={handoff}
                  compact={compact}
                />
              ))}
            </UpgradeGrid>
          </Stack>
        ))}
      </EvidenceSection>
      <EvidenceSection title="Trailing Sessions">
        <Text role="caption" tone="secondary">
          Provider update offers visible to this caller · {report.trailing_sessions.total} total ·{" "}
          {report.trailing_sessions.busy} busy · {report.trailing_sessions.idle} idle ·{" "}
          {report.trailing_sessions.exited} exited · {report.trailing_sessions.other} other ·{" "}
          {report.trailing_sessions.when_idle} when idle
        </Text>
        {trailing.length === 0 ? (
          <Notice tone="neutral" compact>
            No trailing sessions match the current filters.
          </Notice>
        ) : (
          <UpgradeGrid>
            {trailing.map((row) => (
              <TrailingSessionCard
                key={row.session_id}
                report={report}
                row={row}
                handoff={handoff}
                compact={compact}
              />
            ))}
          </UpgradeGrid>
        )}
      </EvidenceSection>
      <WebClientBundle status={webBundle} />
    </Stack>
  );
}
