import { test } from "bun:test";
import assert from "node:assert/strict";
import { buildTaskSummaries, callSummary } from "./backgroundTaskSummaries";
import { backgroundWorkItems, workModelLabel, workTime } from "./backgroundWorkModel";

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
