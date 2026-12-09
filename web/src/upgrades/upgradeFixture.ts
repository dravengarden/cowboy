/** Representative public v1 rows, not a journal payload or live fleet data. */
import type {
  DriftSummary,
  MachineRow,
  OperationRow,
  PluginRow,
  UpgradeOverview,
} from "../api/upgradesApi";

const digest = (char: string) => `sha256:${char.repeat(64)}`;
const time = 1_799_000_000_000;
const emptyDrift = (): DriftSummary => ({
  plugins_outdated: 0,
  plugins_missing: 0,
  plugins_extra: 0,
  components_attention: 0,
  blocked: 0,
  draining: 0,
  requires_reconciliation: 0,
});

export const attentionOperation: OperationRow = {
  kind: "install",
  operation_id: "operation-needs-attention-01",
  machine_id: "machine-a",
  plugin_id: "fixture-agent",
  target_version: "2.0.0",
  generation_digest: digest("b"),
  phase: "needs_attention",
  terminal: false,
  needs_attention: true,
  initiator: "host_operator",
  problem: "unknown_machine_outcome",
  created_at_ms: time - 2000,
  updated_at_ms: time,
};

export const authPendingOperation: OperationRow = {
  ...attentionOperation,
  operation_id: "operation-auth-pending-02",
  machine_id: "machine-b",
  phase: "authentication_pending",
  terminal: true,
  needs_attention: false,
  initiator: "self",
  problem: "authentication_sync_failed",
  updated_at_ms: time + 1000,
};

export const unresolvedUninstall: OperationRow = {
  ...attentionOperation,
  kind: "uninstall",
  operation_id: "operation-earlier-uninstall-03",
  plugin_id: "fixture-extra",
  phase: "restoring_sessions",
  needs_attention: false,
  initiator: "other_product",
  problem: null,
  created_at_ms: time - 10000,
  updated_at_ms: time - 5000,
};

function machineFixtures(): MachineRow[] {
  const installed: PluginRow = {
    plugin_id: "fixture-agent",
    plugin_kind: "agent_provider",
    state: "active",
    desired: true,
    installed_version: "1.0.0",
    generation_digest: digest("a"),
    latest_ready_version: "2.0.0",
    latest_ready_digest: digest("b"),
    rollback_generation_digest: digest("c"),
    min_plugin_sdk: "0.2.0",
    active_session_leases: 2,
    drift_status: "update_available",
    requires_reconciliation: false,
  };
  const a: MachineRow = {
    id: "machine-a",
    display_name: "Test Machine A",
    platform: "linux",
    architecture: "x86_64",
    local: true,
    status: "online",
    connected: true,
    plugin_lifecycle: "managed",
    active_acp_generation: "generation-runtime-a",
    plugin_sdk: {
      plugin_sdk_version: "0.2.0",
      manifest_schema: [1, 3],
      package_schema: [1, 2],
      release_schema: [1, 3],
    },
    active_sessions: 2,
    components: [
      {
        id: { kind: "acp_runtime" },
        state: "active",
        version: "1.0.0",
        generation: "generation-runtime-a",
        digest: digest("e"),
        rollback_generation: "generation-old-a",
        active_leases: 2,
        attention: true,
        convergence: {
          id: { kind: "acp_runtime" },
          state: "draining",
          attempts: 1,
          detail: "Waiting for leased workers",
        },
        update: {
          latest_version: "2.0.0",
          available: true,
          source: "signed Matrix manifest",
          checked_at_ms: time,
          installable: true,
        },
      },
    ],
    plugins: [
      { ...installed, drift_status: "draining_leases" },
      {
        plugin_id: "fixture-extra",
        state: "missing",
        active_session_leases: 0,
        drift_status: "unmanaged",
        requires_reconciliation: true,
      },
      {
        plugin_id: "fixture-current",
        installed_version: "1.0.0",
        generation_digest: digest("a"),
        latest_ready_version: "1.0.0",
        latest_ready_digest: digest("a"),
        state: "active",
        drift_status: "current",
        active_session_leases: 0,
        requires_reconciliation: false,
      },
    ],
    summary: {
      ...emptyDrift(),
      draining: 2,
      components_attention: 1,
      requires_reconciliation: 1,
      blocked: 1,
    },
  };
  const b: MachineRow = {
    ...a,
    id: "machine-b",
    display_name: "Test Machine B",
    local: false,
    platform: "macos",
    architecture: "aarch64",
    plugin_lifecycle: "manual",
    status: "offline",
    connected: false,
    active_sessions: 0,
    active_acp_generation: null,
    plugin_sdk: null,
    components: [],
    plugins: [
      { ...installed, active_session_leases: 0 },
      {
        ...installed,
        plugin_id: "fixture-incompatible",
        drift_status: "sdk_incompatible",
        active_session_leases: 0,
      },
    ],
    summary: { ...emptyDrift(), plugins_outdated: 1, blocked: 1 },
  };
  return [a, b];
}

export function upgradeOverviewFixture(): UpgradeOverview {
  return {
    schema: "cowboy.upgrade-overview/v1",
    generated_at_ms: time,
    service: {
      controller_version: "3.0.0",
      component_release: "3.0.0",
      convergence_freeze: {
        frozen: true,
        reason: "Maintenance window",
        frozen_at_ms: time - 10000,
      },
      desired_manifest_errors: { components: null, plugins: null },
      catalog_coverage: {
        total: 3,
        ready: 2,
        expected: 3,
        covered: 2,
        missing_plugin_ids: ["fixture-extra"],
      },
    },
    summary: {
      ...emptyDrift(),
      machines_total: 2,
      machines_online: 1,
      plugins_outdated: 1,
      blocked: 2,
      draining: 2,
      components_attention: 1,
      requires_reconciliation: 1,
      unresolved_operations: 2,
      operations_attention: 3,
      trailing_sessions: 1,
    },
    machines: machineFixtures(),
    catalog_plugins: [
      {
        plugin_id: "fixture-agent",
        plugin_kind: "agent_provider",
        latest_ready_version: "2.0.0",
        latest_ready_digest: digest("b"),
        min_plugin_sdk: "0.2.0",
        supported_platforms: [{ os: "linux", architecture: "x86_64" }],
      },
      {
        plugin_id: "fixture-service-auth",
        plugin_kind: "authentication_provider",
        latest_ready_version: null,
        latest_ready_digest: null,
        min_plugin_sdk: null,
        supported_platforms: [],
      },
    ],
    operations: [
      authPendingOperation,
      {
        ...attentionOperation,
        kind: "install",
        phase: "installing",
        needs_attention: false,
        problem: null,
        updated_at_ms: time - 1000,
      },
      {
        ...attentionOperation,
        kind: "uninstall",
        phase: "compensated",
        terminal: true,
        needs_attention: false,
        initiator: "admin",
        problem: null,
        operation_id: "operation-completed-04",
      },
    ],
    unresolved_operations: [attentionOperation, unresolvedUninstall],
    trailing_sessions: {
      total: 1,
      busy: 1,
      idle: 0,
      exited: 0,
      other: 0,
      when_idle: 1,
      items: [
        {
          session_id: "session-trailing-a",
          title: "Fixture trailing session",
          machine_id: "machine-a",
          provider: "fixture-agent",
          from_version: "1.0.0",
          to_version: "2.0.0",
          from_digest: digest("a"),
          to_digest: digest("b"),
          status: "busy",
          when_idle: true,
          on_open: false,
        },
      ],
    },
    truncated: false,
    omitted: {
      plugins: 0,
      components: 0,
      operations: 0,
      trailing_sessions: 0,
      machines: 0,
      catalog_plugins: 0,
    },
  };
}
