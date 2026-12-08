import { test } from "bun:test";
import { strict as assert } from "node:assert";
import type { SessionMeta } from "../../protocol";
import type { TaskSummary } from "../../backgroundTasks";
import {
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

test("clear markers suppress only the observed completed result, never a resumed or revised task", () => {
  const first = projectAgents("root", [], [task("native-result")])[0]!;
  const cleared = new Map([[first.key, first.finishedMarker!]]);
  assert.deepEqual(visibleAgents([first], cleared), []);
  const running = projectAgents("root", [], [task("native-result", { group: "active" })]);
  assert.deepEqual(visibleAgents(running, cleared), running);
  const revised = projectAgents("root", [], [task("native-result", { sortAt: 2 })]);
  assert.deepEqual(visibleAgents(revised, cleared), revised);
});

test("working tasks and sessions precede terminal errors, including watched sessions", () => {
  const rows = projectAgents(
    "root",
    [
      session("crashed", { parent_session_id: "root", status: "crashed" }),
      session("interrupted", { parent_session_id: "root", status: "interrupted" }),
      session("busy", { parent_session_id: "root", status: "busy" }),
    ],
    [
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
      task("done"),
    ],
  );
  assert.deepEqual(
    rows.map(({ key, section }) => [key, section]),
    [
      ["task:root:approval", "needs"],
      ["task:root:active", "running"],
      ["session:busy", "running"],
      ["task:root:unseen", "failed"],
      ["task:root:failed", "failed"],
      ["session:crashed", "failed"],
      ["session:interrupted", "failed"],
      ["task:root:done", "done"],
    ],
  );
});

test("completed history defaults closed unless selected and no live or failed work remains", () => {
  const rows = projectAgents(
    "root",
    [],
    [task("done"), task("active", { group: "active" }), task("error", { group: "failed" })],
  );
  const done = rows.filter((row) => row.section === "done");
  assert.equal(defaultCompletedExpanded(rows, done[0]!.key), false);
  assert.equal(defaultCompletedExpanded(done, null), false);
  assert.equal(defaultCompletedExpanded(done, done[0]!.key), true);
  assert.deepEqual(agentFlyoutKeys(rows, false), [
    "task:root:active",
    "task:root:error",
    COMPLETED_TOGGLE,
  ]);
  assert.deepEqual(agentFlyoutKeys(rows, true), [
    "task:root:active",
    "task:root:error",
    COMPLETED_TOGGLE,
    done[0]!.key,
  ]);
});
