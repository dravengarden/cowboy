import type { OperationRow, UpgradeOverview } from "../api/upgradesApi";
import { Notice, Stack, StatusBadge, Text } from "../ui/primitives";
import {
  CopyUpgradeButton,
  EvidenceSection,
  Fact,
  ReadingBadge,
  UpgradeCard,
  type HandoffProps,
} from "./UpgradesPrimitives";
import {
  formatTime,
  humanLabel,
  INITIATOR_LABEL,
  machineName,
  operationAttention,
  operationStatus,
  timelineRows,
  UPGRADE_OPERATIONS_LIMIT,
  type UpgradeFilters,
} from "./upgradesModel";

function OperationCard({
  report,
  row,
  handoff,
  compact,
}: HandoffProps & { report: UpgradeOverview; row: OperationRow }) {
  return (
    <div data-upgrade-operation={row.operation_id} data-operation-phase={row.phase}>
      <UpgradeCard>
        <Stack direction="row" align="center" wrap justify="space-between" gap="xs">
          <Text role="section">
            {humanLabel(row.kind)} · {row.plugin_id}
          </Text>
          <ReadingBadge status={operationStatus(row)} />
        </Stack>
        <Stack direction="row" wrap gap="xs" align="center">
          <Text role="caption" tone="secondary">
            {formatTime(row.updated_at_ms)} · {machineName(report, row.machine_id)}
          </Text>
          <StatusBadge label={INITIATOR_LABEL[row.initiator]} />
          <StatusBadge label={row.target_version} mono />
        </Stack>
        <Fact label="Operation ID" mono>
          {row.operation_id}
        </Fact>
        <Fact label="Target digest" mono>
          {row.generation_digest}
        </Fact>
        {row.problem && (
          <Text
            role="caption"
            tone={row.phase === "authentication_pending" ? "secondary" : "warning"}
          >
            {humanLabel(row.problem)}
          </Text>
        )}
        {row.phase === "authentication_pending" && (
          <Text role="caption" tone="secondary">
            Installation finished with credential synchronization pending.
          </Text>
        )}
        {row.needs_attention && row.phase !== "authentication_pending" && (
          <Text role="caption" tone="warning">
            Inspect plugins.machine_receipt and plugins.recovery_assessment. Reconcile the original
            operation; do not create a duplicate operation ID.
          </Text>
        )}
        {operationAttention(row) && (
          <CopyUpgradeButton
            target={{ kind: "operation", row }}
            handoff={handoff}
            compact={compact}
          />
        )}
      </UpgradeCard>
    </div>
  );
}

export function RolloutsTimelinePanel({
  report,
  filters,
  handoff,
  compact,
}: HandoffProps & { report: UpgradeOverview; filters: UpgradeFilters }) {
  const { unresolved, recent } = timelineRows(report, filters);
  const cards = (rows: OperationRow[]) =>
    rows.map((row) => (
      <OperationCard
        key={JSON.stringify([row.kind, row.operation_id])}
        report={report}
        row={row}
        handoff={handoff}
        compact={compact}
      />
    ));
  return (
    <Stack gap="md">
      <EvidenceSection title="Unresolved operations">
        <Text role="caption" tone="secondary">
          Independent journal read · {report.summary.unresolved_operations} unresolved fleet-wide ·{" "}
          {report.summary.requires_reconciliation} reconciliation fences
        </Text>
        {unresolved.length === 0 ? (
          <Notice tone="neutral" compact>
            No unresolved operations match the current filters.
          </Notice>
        ) : (
          cards(unresolved)
        )}
      </EvidenceSection>
      <EvidenceSection title="Recent rollout receipts">
        <Text role="caption" tone="secondary">
          Newest first · latest {UPGRADE_OPERATIONS_LIMIT} journal entries requested · unresolved
          rows shown above
        </Text>
        {recent.length === 0 ? (
          <Notice tone="neutral" compact>
            No recent receipts match the current filters.
          </Notice>
        ) : (
          cards(recent)
        )}
      </EvidenceSection>
    </Stack>
  );
}
