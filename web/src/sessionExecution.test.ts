import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { sessionExecution, sessionMachinePresentation } from "./sessionExecution.ts";
import type { SessionMeta } from "./protocol.ts";

const session: SessionMeta = {
  id: "s",
  provider: "codex",
  machine_id: "ovh",
  cwd: "/runtime",
  title: "task",
  status: "starting",
};
test("execution details keep runtime and target distinct through preparation and failure", () => {
  assertEquals(sessionExecution(session), {
    state: "local",
    machineId: "ovh",
    cwd: "/runtime",
  });
  const binding = {
    schema: 1,
    runtime: { machine_id: "ovh", cwd: "/runtime" },
    environment: { machine_id: "hawk", protocol: 1 },
    workspace: { cwd: "/target" },
  };
  assertEquals(sessionExecution({ ...session, execution_binding: binding }), {
    state: "ready",
    machineId: "hawk",
    cwd: "/target",
  });
  assertEquals(
    sessionExecution({
      ...session,
      execution_binding: {
        schema: 1,
        runtime: binding.runtime,
        phase: "preparing",
        machine_id: "hawk",
      },
    }).state,
    "preparing",
  );
  for (const value of [
    null,
    { ...binding, schema: 2 },
    {
      ...binding,
      runtime: { machine_id: "other", cwd: "/runtime" },
    },
  ]) {
    assertEquals(sessionExecution({ ...session, execution_binding: value }), {
      state: "unavailable",
      cwd: "Execution environment unavailable",
    });
  }
});

test("machine badges distinguish native remote targets without guessing legacy paths", () => {
  const binding = {
    schema: 1,
    runtime: { machine_id: "ovh", cwd: "/runtime" },
    environment: { machine_id: "hawk", protocol: 1 },
    workspace: { cwd: "/target" },
  };
  const remote = sessionMachinePresentation({
    ...session,
    execution_binding: binding,
  });
  assertEquals(remote.label, "OVH → Hawk");
  assertEquals(remote.remote, true);
  assertEquals(remote.description, "Remote · AI runtime: OVH · Files and commands: Hawk");
  assertEquals(
    sessionMachinePresentation({
      ...session,
      execution_binding: {
        schema: 1,
        runtime: binding.runtime,
        phase: "preparing",
        machine_id: "falcon",
      },
    }).label,
    "OVH → Falcon",
  );
  assertEquals(
    sessionMachinePresentation({
      ...session,
      cwd: "/home/ubuntu/matrix/hawk/columbus",
    }).label,
    "ovh",
  );
  assertEquals(sessionMachinePresentation({ ...session, execution_binding: null }).remote, false);
  assertEquals(
    sessionMachinePresentation({
      ...session,
      machine_id: "hawk",
      execution_binding: {
        ...binding,
        runtime: { machine_id: "hawk", cwd: "/runtime" },
      },
    }).label,
    "hawk",
  );
  assertEquals(sessionMachinePresentation({ ...session, machine_id: "local" }).visible, false);
});

test("remote route remains visible when executor validation fails", () => {
  const binding = {
    schema: 1,
    runtime: { machine_id: "ovh", cwd: "/previous-runtime" },
    environment: { machine_id: "hawk", protocol: 1 },
    workspace: { cwd: "/target" },
  };
  for (const provider of ["codex", "claude-code"]) {
    const meta = { ...session, provider, execution_binding: binding };
    assertEquals(sessionExecution(meta).state, "unavailable");
    const badge = sessionMachinePresentation(meta);
    assertEquals(badge.label, "OVH → Hawk");
    assertEquals(badge.remote, true);
    assertEquals(badge.unavailable, true);
    assertEquals(
      badge.description,
      "Remote · AI runtime: OVH · Files and commands: Hawk · Execution environment unavailable",
    );
  }
  for (const invalid of [
    { ...binding, schema: 2 },
    { ...binding, runtime: { machine_id: "other", cwd: session.cwd } },
    { ...binding, environment: { machine_id: "", protocol: 1 } },
    null,
  ]) {
    assertEquals(
      sessionMachinePresentation({ ...session, execution_binding: invalid }).remote,
      false,
    );
  }
});

test("colocated Antigravity exposes only the finalized local worktree", () => {
  const pending = {
    schema: 1,
    phase: "colocated_pending_v1",
    preparation_id: "prepare",
    session_id: "s",
    machine_id: "hawk",
    workspace_id: "repo",
    source_path: "/src/repo",
    account_id: "account",
  };
  const native = {
    ...session,
    provider: "antigravity",
    provider_account_id: "account",
    machine_id: "hawk",
    workspace_id: "repo",
    workspace_source_path: "/src/repo",
    cwd: "/src/repo",
    execution_binding: pending,
  };
  assertEquals(sessionExecution(native), {
    state: "preparing",
    machineId: "hawk",
    cwd: "Preparing workspace…",
  });
  const binding = {
    schema: 1,
    phase: "colocated_v1",
    pending,
    worktree_incarnation: "incarnation",
    workspace: { id: "repo", worktree_id: "s", source_path: "/src/repo", cwd: "/worktrees/s" },
  };
  const ready = { ...native, cwd: "/worktrees/s", execution_binding: binding };
  assertEquals(sessionExecution(ready), { state: "local", machineId: "hawk", cwd: "/worktrees/s" });
  assertEquals(sessionMachinePresentation(ready).unavailable, false);
  assertEquals(sessionMachinePresentation(ready).remote, false);
  for (const invalid of [
    { ...ready, cwd: "/src/repo" },
    { ...ready, machine_id: "ovh" },
    { ...ready, provider_account_id: "other" },
    { ...ready, provider: "claude-code" },
    {
      ...ready,
      execution_binding: { ...binding, workspace: { ...binding.workspace, worktree_id: "other" } },
    },
  ]) {
    assertEquals(sessionExecution(invalid).state, "unavailable");
  }
});
