import { observedRow, observedSnapshot } from "./tasks/observedTaskFixture.test-support";
import { observedTaskKindLabel, observedTaskTimeLabel, mergeUnifiedTasks } from "./tasks/unifiedTasks";
import { test } from "bun:test";
import assert from "node:assert/strict";
import { buildTaskSummaries, callSummary } from "./backgroundTaskSummaries";
import {
  backgroundCounts,
  commandPreview,
  outputTail,
  toolOrigin,
  toolCommand,
  backgroundWorkItem,
  backgroundWorkItems,
  workModelLabel,
  workTime,
} from "./backgroundWorkModel";

const now = 600_000;
const tasks = buildTaskSummaries({
  subagents: [],
  calls: [],
  approval: null,
  pending: [],
  watchTargets: [
    { id: "executor", provider: "codex", title: "A title", cwd: "/tmp", status: "running" },
  ],
  watches: ["running", "queued", "approval"].map((status, i) => ({
    sender: "parent",
    target: "executor",
    prompt: "opaque-prompt-" + i,
    kind: "create",
    task_id: "t" + i,
    started_at_ms: now - 120_000,
    preset: "codex/sol-6-2-max",
    state: status === "queued" ? "queued" : "running",
    attention: status === "approval" ? "approval" : null,
    last_reminder: null,
  })),
});

test("delegate projection uses task identity, compact preset, reason and working-first ordering", () => {
  const items = backgroundWorkItems(tasks, now);
  assert.deepEqual(
    items.map((item) => item.status),
    ["needs_you", "running", "queued"],
  );
  assert.deepEqual(
    items.map((item) => item.title),
    ["t2", "t0", "t1"],
  );
  assert.equal(workModelLabel(items[0]!), "Sol 6.2 · max");
  assert.equal(workTime(items[0]!, now), "approval");
  assert.equal(workTime(items[1]!, now), "2m");
  assert.deepEqual(items[0]!.open, { kind: "session", id: "executor" });
});

test("completed call is recent for two minutes and duration never ticks", () => {
  const task = callSummary({
    call_id: "review",
    request_id: "op",
    provider: "codex",
    purpose: "review",
    labels: { title: "Review changes" },
    placement: { parent_session_id: "parent", machine_id: "target", workspace_id: "work" },
    child_session_id: "child",
    state: "completed",
    created_at_ms: now - 120_000,
    updated_at_ms: now,
    started_at_ms: now - 120_000,
    finished_at_ms: now,
    configuration: { model: "sol-6-2", reasoning_effort: "max" },
    input_revision: null,
    has_result: true,
    runtime_machine_id: "runtime",
    provider_version: null,
    cancel_requested: false,
    error: null,
    verdict: "approve",
    finding_count: 0,
  });
  const [item] = backgroundWorkItems([task], now + 119_999);
  assert.equal(item?.kind, "review");
  assert.equal(item?.route, "runtime → target");
  assert.equal(workModelLabel(item!), "Sol 6.2 · max");
  assert.equal(workTime(item!, now + 200_000), "2m");
  assert.equal(backgroundWorkItems([task], now + 120_000).length, 0);
  assert.equal(
    backgroundWorkItems([task], now, (key, marker) => key === task.key && marker === String(now))
      .length,
    0,
  );
});

test("command preview skips setup but retains the raw command and known exit", () => {
  const command = "export PATH=/bin:$PATH\nset -euo pipefail\ncd /work\nmake test\necho done";
  const [task] = mergeUnifiedTasks(
    [],
    observedSnapshot(
      observedRow({
        task_kind: "command",
        command_preview: command,
        status: "failed",
        outcome_detail: "exit status 2",
      }),
    ),
  );
  const item = backgroundWorkItem(task!);
  assert.equal(item.command, command);
  assert.equal(commandPreview(command), "make test ↵ echo done");
  assert.equal(commandPreview("bash -lc 'export PATH=/bin:$PATH\n\ncd /work\nmake test'"), "make test");
  assert.equal(item.exit, "exit 2");
  assert.equal(outputTail("first\nlast\n", 1), "last");
  assert.equal(
    outputTail(Array.from({ length: 25 }, (_, i) => i).join("\n")).split("\n").length,
    20,
  );
});

test("aggregate counts are disjoint and quiet when zero", () => {
  const items = backgroundWorkItems(tasks, now);
  assert.deepEqual(backgroundCounts(items), { running: 2, attention: 1, failed: 0 });
  assert.deepEqual(backgroundCounts([]), { running: 0, attention: 0, failed: 0 });
  assert.deepEqual(backgroundCounts([], 2), { running: 2, attention: 0, failed: 0 });
});

test("scheduled waits retain the observed deadline and never infer completion", () => {
  const timer = observedRow({ task_kind: "timer", started_at_ms: 1000, due_at_ms: 45000 });
  assert.equal(observedTaskKindLabel(timer), "Scheduled timer");
  assert.equal(observedTaskTimeLabel(timer, 3000), "in 42s");
  assert.equal(observedTaskTimeLabel(timer, 44000), "in 1s");
  assert.equal(observedTaskTimeLabel(timer, 45000), "Due · awaiting confirmation");
  assert.equal(observedTaskTimeLabel(timer, 46000), "Due · awaiting confirmation");
  for (const [task_kind, label] of [
    ["cron", "Scheduled cron"], ["command", "Background command"],
    ["daemon", "Background daemon"], ["workflow", "Workflow"], ["subagent", "Subagent"], ["swarm", "Swarm"],
  ] as const) {
    const row = observedRow({task_kind, started_at_ms: 1000});
    assert.equal(observedTaskKindLabel(row), label);
    assert.equal(observedTaskTimeLabel(row, 5000), "4s");
    assert.equal(observedTaskTimeLabel(row, 6000), "5s");
  }
  const finished = {...timer, status: "done" as const, ended_at_ms: 4000};
  assert.equal(observedTaskTimeLabel(finished, 50000), "3s");
  assert.equal(observedTaskTimeLabel(finished, 60000), "3s");
});

test("origin links must identify one precise tool, never infer from command text", () => {
  const [task] = mergeUnifiedTasks([], observedSnapshot(observedRow({aliases: ["tool-id"]})));
  const tool = {kind: "tool" as const, key: "42", id: "tool-id", title: "Bash", toolName: "Bash", toolKind: "execute", status: "running", rawInput: {command: "make test", cwd: "/work"}};
  assert.equal(toolOrigin(task!, [tool]), tool);
  assert.equal(toolCommand(task!, tool), "make test");
  assert.equal(toolOrigin(task!, [{...tool, id: "other"}]), undefined);
  assert.equal(toolOrigin(task!, [tool, {...tool, key: "43"}]), undefined);
});
