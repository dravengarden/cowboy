import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  buildUpgradeHandoffPrompt,
  operationAttention,
  operationStatus,
  componentStatus,
  pluginGroups,
  pluginStatus,
  sessionStatus,
  timelineRows,
  type UpgradeHandoffTarget,
} from "./upgradesModel";
import { attentionOperation, authPendingOperation, upgradeOverviewFixture } from "./upgradeFixture";

test("matrix groups are attention-first without estimating drift or inventing cells", () => {
  const report = upgradeOverviewFixture();
  const all = pluginGroups(report, { machineId: null, status: "all" });
  assert.equal(all[0]?.id, "fixture-extra");
  assert.equal(pluginStatus(all[0]!.cells[0]!.row).label, "Needs reconcile");
  const filtered = pluginGroups(report, { machineId: "machine-b", status: "attention" });
  assert.deepEqual(
    filtered.map((group) => group.id),
    ["fixture-incompatible", "fixture-agent"],
  );
  assert.ok(
    filtered.flatMap((group) => group.cells).every(({ machine }) => machine.id === "machine-b"),
  );
  assert.equal(all.find(({ id }) => id === "fixture-service-auth")?.cells.length, 0);
});

test("fresh unresolved evidence wins over cached history and auth pending is terminal informational", () => {
  const report = upgradeOverviewFixture();
  const { unresolved, recent } = timelineRows(report, { machineId: null, status: "all" });
  assert.deepEqual(
    unresolved.map(({ operation_id }) => operation_id),
    ["operation-needs-attention-01", "operation-earlier-uninstall-03"],
  );
  assert.equal(unresolved[0]?.phase, "needs_attention");
  assert.equal(recent[0]?.phase, "authentication_pending");
  assert.equal(
    recent.filter(({ operation_id }) => operation_id === attentionOperation.operation_id).length,
    0,
  );
  assert.equal(operationAttention(authPendingOperation), false);
  assert.deepEqual(operationStatus(authPendingOperation), {
    label: "Auth sync pending",
    tone: "neutral",
  });
  assert.equal(operationAttention(attentionOperation), true);
  assert.deepEqual(timelineRows(report, { machineId: "machine-b", status: "attention" }), {
    unresolved: [],
    recent: [authPendingOperation],
  });
});

test("in-progress upgrades and busy sessions use the theme accent, not informational paint", () => {
  const report = upgradeOverviewFixture();
  const plugin = report.machines[0]!.plugins[0]!;
  for (const drift_status of ["draining_leases", "installing", "uninstalling"] as const)
    assert.equal(pluginStatus({ ...plugin, requires_reconciliation: false, drift_status }).tone, "accent");
  const component = report.machines.flatMap((machine) => machine.components)
    .find((row) => row.convergence)!;
  assert.equal(componentStatus({
    ...component,
    convergence: { ...component.convergence!, state: "verifying" },
  }).tone, "accent");
  const trailing = report.trailing_sessions.items[0]!;
  assert.equal(sessionStatus({ ...trailing, status: "busy" }).tone, "accent");
  assert.equal(sessionStatus({ ...trailing, status: "starting" }).tone, "accent");
});

test("clipboard prompts are scoped, read-first and preserve exact operation identity", () => {
  const targets: [UpgradeHandoffTarget, string][] = [
    [{ kind: "fleet" }, "Audit fleet"],
    [{ kind: "freeze" }, "Do not lift the freeze automatically"],
    [{ kind: "catalog" }, "Catalog coverage"],
    [{ kind: "machine", machineId: "machine-a" }, 'machine_id="machine-a"'],
    [
      { kind: "plugin", machineId: "machine-a", pluginId: "fixture-agent", fenced: true },
      'plugin_id="fixture-agent" on machine_id="machine-a"',
    ],
    [
      { kind: "component", machineId: "machine-b", component: { kind: "zed_adapter", slot: "v1" } },
      'kind="zed_adapter", slot="v1" on machine_id="machine-b"',
    ],
    [
      {
        kind: "session",
        machineId: "machine-a",
        sessionId: "session-trailing-a",
        provider: "fixture-agent",
      },
      'session_id="session-trailing-a"',
    ],
    [{ kind: "operation", row: attentionOperation }, 'operation_id="operation-needs-attention-01"'],
  ];
  for (const [target, text] of targets) {
    const prompt = buildUpgradeHandoffPrompt(target);
    assert.ok(
      prompt.startsWith(
        '/matrix:upgrade Start with matrix.control.read("diagnostics.upgrade_overview", {})',
      ),
    );
    assert.ok(prompt.includes(text), text);
    assert.ok(prompt.includes("before any authorized changes"));
  }
  const operation = buildUpgradeHandoffPrompt({ kind: "operation", row: attentionOperation });
  assert.match(operation, /plugins\.machine_receipt and plugins\.recovery_assessment/);
  assert.match(operation, /without creating a duplicate operation ID/);
  const auth = buildUpgradeHandoffPrompt({ kind: "operation", row: authPendingOperation });
  assert.match(auth, /Authentication sync is pending/);
  assert.doesNotMatch(auth, /plugins\.recovery_assessment/);
});
