import type { MachineRow, PluginRow, UpgradeOverview } from "../api/upgradesApi";
import { Notice, Stack, StatusBadge, Text } from "../ui/primitives";
import { UI_WEIGHT } from "../ui/tokens/designTokens";
import {
  CopyUpgradeButton,
  Fact,
  ReadingBadge,
  UpgradeCard,
  UpgradeGrid,
  type HandoffProps,
} from "./UpgradesPrimitives";
import {
  humanLabel,
  pluginAttention,
  pluginGroups,
  pluginStatus,
  type UpgradeFilters,
} from "./upgradesModel";

function PluginCell({
  machine,
  row,
  handoff,
  compact,
}: HandoffProps & { machine: MachineRow; row: PluginRow }) {
  return (
    <div
      data-upgrade-plugin={row.plugin_id}
      data-machine-id={machine.id}
      data-drift-status={row.drift_status}
      data-requires-reconciliation={row.requires_reconciliation}
    >
      <UpgradeCard>
        <Stack direction="row" wrap align="center" justify="space-between" gap="xs">
          <Text role="body" weight={UI_WEIGHT.strong}>
            {machine.display_name}
          </Text>
          <ReadingBadge status={pluginStatus(row)} />
        </Stack>
        <Stack direction="row" wrap gap="xs">
          {row.desired !== undefined && (
            <StatusBadge label={row.desired ? "Desired" : "Not desired"} />
          )}
          <StatusBadge label={`${row.active_session_leases} leases`} />
          {row.rollback_generation_digest && <StatusBadge label="Rollback retained" tone="neutral" />}
        </Stack>
        <Fact label="Installed" mono>
          {row.installed_version ?? "Not installed"}
        </Fact>
        <Fact label="Latest ready for this platform" mono>
          {row.latest_ready_version ?? "No ready release reported"}
        </Fact>
        {row.min_plugin_sdk && <Fact label="Minimum Plugin SDK">{row.min_plugin_sdk}</Fact>}
        {row.generation_digest && (
          <Fact label="Installed digest" mono>
            {row.generation_digest}
          </Fact>
        )}
        {row.latest_ready_digest && (
          <Fact label="Ready digest" mono>
            {row.latest_ready_digest}
          </Fact>
        )}
        {row.rollback_generation_digest && (
          <Fact label="Rollback digest" mono>
            {row.rollback_generation_digest}
          </Fact>
        )}
        {row.requires_reconciliation && (
          <Text role="caption" tone="warning">
            Lifecycle fence · {humanLabel(row.drift_status)}. Inspect the original operation.
          </Text>
        )}
        {pluginAttention(row) && (
          <CopyUpgradeButton
            target={{
              kind: "plugin",
              machineId: machine.id,
              pluginId: row.plugin_id,
              fenced: row.requires_reconciliation,
            }}
            handoff={handoff}
            compact={compact}
          />
        )}
      </UpgradeCard>
    </div>
  );
}

export function PluginsMatrixPanel({
  report,
  filters,
  handoff,
  compact,
}: HandoffProps & { report: UpgradeOverview; filters: UpgradeFilters }) {
  const groups = pluginGroups(report, filters);
  return (
    <Stack gap="md">
      <Text role="caption" tone="secondary">
        Plugin × Machine · attention first. Only inventory and desired slots reported by the
        Controller are shown.
      </Text>
      {groups.length === 0 && (
        <Notice tone="neutral" compact>
          No Plugin slots match the current filters.
        </Notice>
      )}
      {groups.map(({ id, catalog, cells }) => (
        <Stack key={id} gap="sm">
          <Stack gap="xxs">
            <Text role="section" as="h3" sx={{ m: 0 }}>
              {id}
            </Text>
            {catalog ? (
              <Text role="caption" tone="secondary">
                {humanLabel(catalog.plugin_kind)} · Catalog latest ready:{" "}
                {catalog.latest_ready_version ?? "None"} · Minimum SDK:{" "}
                {catalog.min_plugin_sdk ?? "Not reported"}
              </Text>
            ) : (
              <Text role="caption" tone="secondary">
                No Catalog entry reported
              </Text>
            )}
          </Stack>
          {cells.length ? (
            <UpgradeGrid>
              {cells.map(({ machine, row }) => (
                <PluginCell
                  key={machine.id}
                  machine={machine}
                  row={row}
                  handoff={handoff}
                  compact={compact}
                />
              ))}
            </UpgradeGrid>
          ) : (
            <Text role="caption" tone="secondary">
              Catalog only · no Machine slot reported.
            </Text>
          )}
        </Stack>
      ))}
    </Stack>
  );
}
