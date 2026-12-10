import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  backgroundCounts,
  backgroundWorkItems,
  workTier,
} from "./backgroundWorkModel";
import {
  buildTaskSummaries,
  acknowledgeTask,
  acknowledgedInSession,
  setAcknowledgementTransport,
} from "./backgroundTaskSummaries";
import {
  legacySyncFailureFixture,
  priorityFixture,
} from "./backgroundPriorityFixture.test-support";
import { observedRow, observedSnapshot } from "./tasks/observedTaskFixture.test-support";
import { mergeUnifiedTasks } from "./tasks/unifiedTasks";
import { derive } from "./derive";

const now = 1_800_000_000_000;

test("Antigravity retained sync success/failures are transcript only; confirmed async survives and preserves exit", () => {
  const { rows, transcriptItems } = legacySyncFailureFixture(now);
  const syncDone = { ...rows[0]!, status: "done" as const };
  const sync = { ...observedSnapshot(rows[0]!), items: [syncDone, rows[1]!] };
  assert.equal(transcriptItems.length, 2);
  assert.equal(mergeUnifiedTasks([], sync, transcriptItems).length, 0);
  assert.equal(
    backgroundCounts(backgroundWorkItems(mergeUnifiedTasks([], sync, transcriptItems), now)).failed,
    0,
  );
  const asyncRow = {
    ...rows[1]!,
    background_confirmed: true,
    outcome_detail: "exit 1",
    result_delivery: "delivered" as const,
  };
  const tasks = mergeUnifiedTasks([], { ...sync, items: [syncDone, asyncRow] }, transcriptItems);
  assert.deepEqual(
    tasks.map((task) => task.key),
    [asyncRow.task_id],
  );
  assert.equal(backgroundCounts(backgroundWorkItems(tasks, now)).failed, 1);
  assert.equal(backgroundWorkItems(tasks, now)[0]?.exit, "exit 1");

  const first = transcriptItems[0]!;
  assert.equal(first.kind, "tool");
  if (first.kind !== "tool") throw Error("fixture");
  const legacyAsync = {
    ...first,
    status: "completed",
    content:
      "Tool is running as a background task with Task ID: fixture/native\nCommand exited with code 1.",
  };
  assert.equal(mergeUnifiedTasks([], observedSnapshot(rows[0]!), [legacyAsync]).length, 1);
  const insideWindow = { ...first, status: "in_progress", content: undefined };
  assert.equal(
    mergeUnifiedTasks([], observedSnapshot({ ...rows[0]!, status: "running" }), [insideWindow])
      .length,
    0,
  );
  assert.equal(
    mergeUnifiedTasks(
      [],
      observedSnapshot({ ...rows[0]!, status: "running", background_confirmed: true }),
      [insideWindow],
    ).length,
    1,
  );
  // Historical truncation and ambiguous tool IDs are not proof of synchronous work.
  assert.equal(mergeUnifiedTasks([], observedSnapshot(rows[0]!), []).length, 1);
  assert.equal(
    mergeUnifiedTasks([], observedSnapshot(rows[0]!), [first, { ...first, key: "99" }]).length,
    1,
  );
});

for (const provider of ["claude-code", "codex"] as const) {
  test(
    provider +
      " foreground shell success/failure never registers a task; native background membership is authoritative",
    () => {
      const name = provider === "claude-code" ? "Bash" : "exec_command";
      const syncInput =
        provider === "claude-code"
          ? { command: "echo fixture", run_in_background: false }
          : { cmd: ["sh", "-c", "echo fixture"], yield_time_ms: 1000 };
      const timeline = derive(
        ["completed", "failed"].map((status, i) => ({
          session_id: provider,
          seq: i + 1,
          kind: "update" as const,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "sync-" + i,
            kind: "execute",
            name,
            status,
            rawInput: syncInput,
            rawOutput: { exit_code: i },
          },
        })),
      );
      const empty = { ...observedSnapshot(observedRow()), items: [], active_count: 0 };
      const foreground = mergeUnifiedTasks([], empty, timeline);
      assert.deepEqual(backgroundWorkItems(foreground, now), []);
      const asyncInput =
        provider === "claude-code" ? { ...syncInput, run_in_background: true } : syncInput;
      const async = derive([
        {
          session_id: provider,
          seq: 3,
          kind: "update",
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "async",
            kind: "execute",
            name,
            status: "completed",
            rawInput: asyncInput,
            rawOutput:
              provider === "claude-code" ? { task_id: "async" } : { session_id: "terminal-async" },
          },
        },
      ]);
      const row = observedRow({
        source: "native_acp",
        entity_type: "terminal",
        task_kind: null,
        aliases: ["async"],
        task_id: "native_acp:" + provider,
        title: "Build",
        started_at_ms: now - 2000,
      });
      const items = backgroundWorkItems(
        mergeUnifiedTasks([], observedSnapshot(row), [...timeline, ...async]),
        now,
      );
      assert.equal(items.length, 1);
      assert.equal(items[0]?.kind, "command");
      assert.equal(items[0]?.status, "running");
      // Even auto-backgrounded Bash may not have run_in_background=true:
      // the provider's native background membership, not the request hint, wins.
      assert.equal(mergeUnifiedTasks([], observedSnapshot(row), timeline).length, 1);
    },
  );
}

const delegates = buildTaskSummaries({
  subagents: [],
  approval: null,
  pending: [],
  calls: [
    {
      call_id: "review",
      request_id: "review-op",
      purpose: "review",
      labels: { title: "Review" },
      provider: "codex",
      placement: {
        parent_session_id: "density-parent",
        machine_id: "hawk",
        workspace_id: "fixture",
      },
      child_session_id: "review-child",
      state: "running",
      created_at_ms: now - 3000,
      updated_at_ms: now,
      provider_version: null,
      input_revision: null,
      has_result: false,
      cancel_requested: false,
      error: null,
    },
  ],
  watchTargets: [
    { id: "executor", title: "Worker", provider: "codex", cwd: "/work", status: "running" },
  ],
  watches: [
    {
      sender: "density-parent",
      target: "executor",
      prompt: "brief",
      kind: "create",
      task_id: "delegate",
      started_at_ms: now - 5000,
      state: "running",
      last_reminder: null,
      attention: null,
      preset: null,
    },
  ],
});

test("active work precedes finished history, with agent tier first among active work", () => {
  const { tasks } = priorityFixture("mixed", delegates, now);
  const child = mergeUnifiedTasks(
    [],
    observedSnapshot(
      observedRow({
        task_kind: "subagent",
        kind: "subagent",
        task_id: "child",
        status: "done",
        ended_at_ms: now - 180_000,
        child_session_id: "linked-child",
      }),
    ),
  )[0]!;
  const items = backgroundWorkItems([...tasks, child], now);
  assert.deepEqual(items.map(workTier), [
    "agent",
    "agent",
    "command",
    "command",
    "call",
    "agent",
    "command",
  ]);

});

test("undeliverable observed failures acknowledge locally and post the account key", () => {
  const { tasks, transcriptItems } = priorityFixture("mixed", delegates, now);
  const found = tasks.find((task) => task.unified?.status === "failed")!;
  const failed = {
    ...found,
    attention: "failed_unseen" as const,
    unified: { ...found.unified!, result_delivery: "undeliverable" as const },
  };
  assert.equal(failed.attention, "failed_unseen");
  let posted = false;
  setAcknowledgementTransport(() => {
    posted = true;
    return Promise.resolve(true);
  });
  try {
    acknowledgeTask("priority-ack", failed);
    const marker = "blocker:" + failed.unified!.ended_at_ms + ":undeliverable";
    assert(acknowledgedInSession("priority-ack", failed.key, marker));
    assert(!acknowledgedInSession("other-session", failed.key, marker));
    const project = mergeUnifiedTasks(
      [],
      observedSnapshot(failed.unified!),
      transcriptItems,
      (key, marker) => acknowledgedInSession("priority-ack", key, marker),
    );
    assert.equal(project[0]?.attention, "none");
    const work = backgroundWorkItems(project, now, (key, marker) =>
      acknowledgedInSession("priority-ack", key, marker),
    );
    assert.equal(work[0]?.seen, true);
    assert.equal(posted, true);
  } finally {
    setAcknowledgementTransport(null);
  }
});
