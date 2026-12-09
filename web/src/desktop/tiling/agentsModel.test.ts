import { test } from "bun:test";
import { strict as assert } from "node:assert";
import type { SessionMeta } from "../../protocol";
import type { TaskSummary } from "../../backgroundTasks";
import type { TaskRow } from "../../api/sessionTasks";
import {
  agentDetailAt,
  agentFlyoutKeys,
  COMPLETED_TOGGLE,
  defaultCompletedExpanded,
  projectAgents,
  stepAgent,
  visibleAgents,
} from "./agentsModel";

function session(id: string, extra: Partial<SessionMeta> = {}): SessionMeta {
  return { id, provider: "codex", cwd: "/workspace", title: id, status: "running", ...extra };
}

function task(key: string, extra: Partial<TaskSummary> = {}): TaskSummary {
  return {
    key,
    source: "observed",
    title: key,
    subtitle: "Observed task",
    group: "done",
    chip: "Done",
    attention: "none",
    parentKey: null,
    childAttention: 0,
    childCount: 0,
    canStop: false,
    anchorSeq: null,
    health: null,
    pendingRequests: 0,
    sortAt: 1,
    diag: {
      source: "observed",
      entity: key,
      execution: null,
      incarnation: null,
      sourceRevision: "1",
      observedSeq: null,
      anchorSeq: null,
      reconciledBy: null,
      reconciledAt: null,
    },
    ...extra,
  };
}

test("Agents projects observed tasks and attached descendants once, in attention order", () => {
  const rows = projectAgents(
    "root",
    [
      session("root"),
      session("fork", { forked_from: "root", status: "busy" }),
      session("delegated", { parent_session_id: "root", parent_relation: "delegation" }),
      session("needs", { parent_session_id: "root", attention: { approvals: 1, questions: 0 } }),
      session("detached", { forked_from: "root", sidebar_detached: true }),
      session("managed", {
        parent_session_id: "root",
        execution_binding: { schema: 1, phase: "managed_child", parent_session_id: "root" },
      }),
      session("elsewhere"),
    ],
    [
      task("watch:delegated", {
        source: "watch",
        watch: {
          target: "delegated",
          provider: "codex",
          startedAt: 1,
          providerVersion: undefined,
          providerDigest: undefined,
        },
      }),
      task("native-result"),
    ],
  );
  assert.deepEqual(
    rows.map((row) => [row.key, row.section]),
    [
      ["session:needs", "needs"],
      ["session:fork", "running"],
      ["session:delegated", "done"],
      ["task:root:native-result", "done"],
    ],
  );
  assert.equal(stepAgent(rows, rows[0]!.key, -1), rows.at(-1));
  assert.equal(stepAgent(rows, rows.at(-1)!.key, 1), rows[0]);
});

test("clear markers suppress observed completed and failed results, never a resumed or revised task", () => {
  const first = projectAgents("root", [], [task("native-result")])[0]!;
  const failed = projectAgents("root", [], [task("failed-result", { group: "failed" })])[0]!;
  const cleared = new Map([
    [first.key, first.finishedMarker!],
    [failed.key, failed.finishedMarker!],
  ]);
  assert.deepEqual(visibleAgents([first, failed], cleared), []);
  const running = projectAgents("root", [], [task("native-result", { group: "active" })]);
  assert.deepEqual(visibleAgents(running, cleared), running);
  const revised = projectAgents("root", [], [task("native-result", { sortAt: 2 })]);
  assert.deepEqual(visibleAgents(revised, cleared), revised);
});

test("working tasks and sessions precede terminal errors, and terminal errors keep recency order with done", () => {
  const rows = projectAgents(
    "root",
    [
      session("crashed", { parent_session_id: "root", status: "crashed" }),
      session("interrupted", { parent_session_id: "root", status: "interrupted" }),
      session("busy", { parent_session_id: "root", status: "busy" }),
    ],
    [
      task("recent-done"),
      task("unseen", { attention: "failed_unseen", group: "failed" }),
      task("failed", { group: "failed" }),
      task("active", { group: "active" }),
      task("approval", { group: "needs_you" }),
      task("watch:busy", {
        source: "watch",
        watch: {
          target: "busy",
          provider: "codex",
          startedAt: 1,
          providerVersion: undefined,
          providerDigest: undefined,
        },
        group: "failed",
      }),
      task("older-done"),
    ],
  );
  assert.deepEqual(
    rows.map(({ key, section }) => [key, section]),
    [
      ["task:root:approval", "needs"],
      ["task:root:active", "running"],
      ["session:busy", "running"],
      ["task:root:recent-done", "done"],
      ["task:root:unseen", "failed"],
      ["task:root:failed", "failed"],
      ["task:root:older-done", "done"],
      ["session:crashed", "failed"],
      ["session:interrupted", "failed"],
    ],
  );
});

test("completed history folds both done and failed rows unless selected with no live work", () => {
  const rows = projectAgents(
    "root",
    [],
    [task("done"), task("active", { group: "active" }), task("error", { group: "failed" })],
  );
  const done = rows.filter((row) => row.section === "done");
  const terminal = rows.filter((row) => row.section !== "running");
  assert.equal(defaultCompletedExpanded(rows, done[0]!.key), false);
  assert.equal(defaultCompletedExpanded(terminal, null), false);
  assert.equal(defaultCompletedExpanded(terminal, done[0]!.key), true);
  assert.deepEqual(agentFlyoutKeys(rows, false), ["task:root:active", COMPLETED_TOGGLE]);
  assert.deepEqual(agentFlyoutKeys(rows, true), [
    "task:root:active",
    COMPLETED_TOGGLE,
    done[0]!.key,
    "task:root:error",
  ]);
});

test("session status distinguishes interruption, crash, and unclassified pending input", () => {
  const rows = projectAgents(
    "root",
    [
      session("busy", {
        parent_session_id: "root",
        status: "busy",
        attention: { approvals: 0, questions: 0, other: 1 },
      }),
      session("idle", {
        parent_session_id: "root",
        status: "running",
        attention: { approvals: 0, questions: 0, other: 1 },
      }),
      session("paused", { parent_session_id: "root", status: "interrupted" }),
      session("crashed", {
        parent_session_id: "root",
        status: "crashed",
        recoverable_live_worker: true,
      }),
    ],
    [],
  );
  assert.deepEqual(
    rows.map((row) => row.section),
    ["needs", "needs", "failed", "failed"],
  );
  assert.equal(rows[2]?.glyphStatus, "interrupted");
  assert.equal(rows[3]?.state, "Turn failed · retry available");
});

test("live approvals override stale watch attention and clear without a status change", () => {
  const sessions = [session("child", { parent_session_id: "root", status: "busy" })];
  const watch = task("watch", {
    source: "watch",
    group: "needs_you",
    watch: {
      target: "child",
      provider: "codex",
      providerVersion: undefined,
      providerDigest: undefined,
      startedAt: 1,
      attention: "approval",
    },
  });
  assert.equal(projectAgents("root", sessions, [], new Set(["child"]), true)[0]?.section, "needs");
  assert.equal(projectAgents("root", sessions, [watch], new Set(), true)[0]?.section, "running");
  assert.equal(projectAgents("root", sessions, [watch], new Set(), false)[0]?.section, "needs");
  assert.equal(
    projectAgents(
      "root",
      sessions,
      [{ ...watch, watch: { ...watch.watch!, attention: "offline" } }],
      new Set(),
      true,
    )[0]?.section,
    "needs",
  );
});

test("structured observed kinds override schedule aliases and time follows the supplied clock", () => {
  const observed = (extra: Partial<TaskRow> = {}) => task("native", {
    group: "active",
    chip: "Running",
    subtitle: "",
    unified: {
      task_id: "native",
      aliases: ["schedule:legacy"],
      kind: "tool",
      entity_type: "task",
      source: "direct_native_observed",
      status: "running",
      needs_user_action: false,
      outcome_detail: null,
      reporting_freshness: "live",
      title: "Reminder",
      command_preview: null,
      started_at_ms: 1000,
      ended_at_ms: null,
      updated_at_ms: 3000,
      stop_capability: "none",
      output_capability: "none",
      output_total_bytes: null,
      child_session_id: null,
      anchor_seq: null,
      delivery_worker_epoch: null,
      delivery_turn_id: null,
      turn_seq: null,
      assignment_generation: null,
      ...extra,
    },
  });
  const project = (task: TaskSummary, now: number) =>
    projectAgents("root", [], [task], new Set(), false, now)[0]!;
  const timer = observed({ task_kind: "timer", due_at_ms: 45000 });
  assert.equal(project({ ...timer, subtitle: "Check build" }, 3000).detail, "Scheduled timer · in 42s · Check build");
  const structural = projectAgents("root", [], [timer], new Set(), false, null)[0]!;
  assert.equal(structural.detail, "Scheduled timer");
  assert.equal(agentDetailAt(structural, 3000), "Scheduled timer · in 42s");
  assert.equal(agentDetailAt(structural, 44000), "Scheduled timer · in 1s");
  assert.equal(structural.detail, "Scheduled timer");
  assert.equal(project(timer, 44000).detail, "Scheduled timer · in 1s");
  for (const now of [45000, 46000]) {
    const row = project(timer, now);
    assert.equal(row.detail, "Scheduled timer · Due · awaiting confirmation");
    assert.equal(row.section, "running");
    assert.equal(row.finishedMarker, undefined);
  }
  for (const [task_kind, label] of [
    ["cron", "Scheduled cron"], ["command", "Background command"],
    ["daemon", "Background daemon"],
    ["workflow", "Workflow"], ["subagent", "Subagent"], ["swarm", "Swarm"],
  ] as const) {
    const running = observed({ task_kind });
    assert.equal(project(running, 5000).detail, `${label} · 4s`);
    assert.equal(project(running, 6000).detail, `${label} · 5s`);
  }
  const legacy = observed({ started_at_ms: null });
  assert.equal(project(legacy, 6000).detail, "Scheduled timer");
  assert.equal(project(observed({ task_kind: null, started_at_ms: null, aliases: [] }), 6000).detail, "");
  const finished = { ...observed({ task_kind: "timer", status: "done", ended_at_ms: 4000, due_at_ms: 45000 }), group: "done" as const };
  assert.equal(project(finished, 50000).detail, "Scheduled timer · 3s");
  assert.equal(project(finished, 60000).detail, "Scheduled timer · 3s");
});

test("idle children with only passive daemons are settled, not working", () => {
  for (const [passive, section] of [[0, "running"], [1, "running"], [2, "done"]] as const) {
    const rows = projectAgents("root", [
      session("child", { parent_session_id: "root", background_tasks: 2, passive_background_tasks: passive }),
    ], []);
    assert.equal(rows[0]?.section, section);
  }
});

test("call and observed task agent rows carry their resolved Provider identity", () => {
  const call = {
    call_id: "review", request_id: "r", provider: "claude", purpose: "review", labels: {},
    placement: { parent_session_id: "root", machine_id: "m", workspace_id: "w" },
    child_session_id: "managed", state: "running" as const, created_at_ms: 1,
    updated_at_ms: 2, input_revision: null, has_result: false, runtime_machine_id: "m",
    provider_version: "1", cancel_requested: false, error: null,
  };
  const rows = projectAgents("root", [session("root")], [
    task("call:review", { source: "call", call }), task("native"),
  ]);
  assert.equal(rows.find((row) => row.task?.call)?.provider, "claude");
  assert.equal(rows.find((row) => row.task?.call)?.providerVersion, "1");
  assert.equal(rows.find((row) => row.task?.key === "native")?.provider, "codex");
  const withChild = projectAgents("root", [session("root"), session("managed", {
    provider: "claude", provider_version: "2", provider_generation_digest: "digest",
    execution_binding: { schema: 1, phase: "managed_child", parent_session_id: "root" },
  })], [task("call:review", { source: "call", call })]);
  assert.equal(withChild[0]?.providerVersion, "2");
  assert.equal(withChild[0]?.providerDigest, "digest");
});

test("Agents roster follows the server-resolved parent and preserves fork labels", () => {
  const sessions = [
    session("old", { trashed_at_ms: 1 }),
    session("new", { continued_from: "old" }),
    session("child", { parent_session_id: "old", sidebar_parent_id: "new", parent_relation: "delegation" }),
    session("fork", { forked_from: "old", sidebar_parent_id: "new" }),
  ];
  assert.deepEqual(projectAgents("new", sessions, []).map((row) => [row.key, row.detail]), [
    ["session:child", "Delegation · codex"],
    ["session:fork", "Fork · codex"],
  ]);
  assert.deepEqual(projectAgents("old", sessions, []), []);
});
