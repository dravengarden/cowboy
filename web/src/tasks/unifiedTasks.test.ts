import { test } from "bun:test";
import { strict as assert } from "node:assert";
import type { TaskRow, TaskStatus } from "../api/sessionTasks";
import { displayObservedTaskTitle, mergeUnifiedTasks, observedTaskKindLabel, formatCountdown, observedTaskNeedsClock, observedTaskTimeLabel } from "./unifiedTasks";
import { observedRow, observedSnapshot } from "./observedTaskFixture.test-support";

const timing = {
  status: "running",
  started_at_ms: 1000,
  ended_at_ms: null,
  updated_at_ms: 4000,
} satisfies Partial<TaskRow>;

test("countdown rounds up, pads compact units, and never claims completion", () => {
  assert.equal(formatCountdown(45000, 0), "in 45s");
  assert.equal(formatCountdown(1, 0), "in 1s");
  assert.equal(formatCountdown(184001, 0), "in 3m 05s");
  assert.equal(formatCountdown(3720000, 0), "in 1h 02m");
  assert.equal(formatCountdown(1000, 1000), "Due · awaiting confirmation");
  assert.equal(formatCountdown(1000, 5000), "Due · awaiting confirmation");
});

test("all active statuses prefer finite deadlines to elapsed time", () => {
  const statuses: TaskStatus[] = ["queued", "starting", "running", "waiting_input", "stopping"];
  for (const status of statuses) {
    const row = { ...timing, status, due_at_ms: 5000 };
    assert.equal(observedTaskTimeLabel(row, 3000), "in 2s");
    assert.equal(observedTaskTimeLabel(row, 5000), "Due · awaiting confirmation");
    assert.equal(observedTaskTimeLabel(row, 6000), "Due · awaiting confirmation");
    assert.equal(observedTaskNeedsClock(row), true);
  }
});

test("elapsed time uses real starts and freezes on terminal observations", () => {
  assert.equal(observedTaskTimeLabel(timing, 4000), "3s");
  assert.equal(observedTaskTimeLabel({ ...timing, due_at_ms: null }, 66000), "1m 5s");
  for (const status of ["done", "failed", "stopped", "expired", "interrupted"] as const) {
    const row = { ...timing, status, due_at_ms: 5000, ended_at_ms: 3000 };
    assert.equal(observedTaskTimeLabel(row, 20000), "2s");
    assert.equal(observedTaskTimeLabel(row, 30000), "2s");
    assert.equal(observedTaskNeedsClock(row), false);
    assert.equal(observedTaskTimeLabel({ ...row, ended_at_ms: null }, 30000), "3s");
  }
});

test("missing, null and nonfinite legacy timestamps never invent durations", () => {
  const row = { ...timing, started_at_ms: null };
  assert.equal(observedTaskTimeLabel(row, 10000), null);
  assert.equal(observedTaskNeedsClock(row), false);
  assert.equal(observedTaskTimeLabel({ ...row, due_at_ms: null }, 10000), null);
  const { started_at_ms: _, ...missing } = row;
  const legacy = missing as typeof row;
  assert.equal(observedTaskTimeLabel(legacy, 10000), null);
  assert.equal(observedTaskNeedsClock(legacy), false);
  assert.equal(
    observedTaskTimeLabel({ ...row, started_at_ms: NaN, due_at_ms: Infinity }, 10000),
    null,
  );
  assert.equal(observedTaskTimeLabel({ ...row, due_at_ms: 11000 }, 10000), "in 1s");
  assert.equal(observedTaskNeedsClock({ ...row, due_at_ms: 11000 }), true);
  assert.equal(observedTaskTimeLabel({ ...timing, due_at_ms: NaN }, 10000), "9s");
});

test("legacy native schedule titles become compact durations", () => {
  for (const [title, expected] of [
    ["780", "Timer 13m"], ["1140", "Timer 19m"], ["120", "Timer 2m"],
    ["900", "Timer 15m"], ["75", "Timer 1m 15s"], ["45", "Timer 45s"],
    ["3900", "Timer 1h 5m"], [" 780 ", "Timer 13m"],
  ]) {
    assert.equal(displayObservedTaskTitle(observedRow({ title })), expected);
  }
  for (const title of ["0", "-1", "1.5", "abc", "Timer 13m · Check", "31536001", "9".repeat(400)]) {
    assert.equal(displayObservedTaskTitle(observedRow({ title })), title);
  }
  assert.equal(displayObservedTaskTitle(observedRow({ task_kind: "command" })), "780");
  assert.equal(displayObservedTaskTitle(observedRow({ source: "other" })), "780");
  assert.equal(displayObservedTaskTitle(observedRow({ task_kind: null, aliases: ["schedule:old"] })), "Timer 13m");
  assert.equal(displayObservedTaskTitle(observedRow({ task_kind: null, task_id: "schedule:old" })), "Timer 13m");
  const [task] = mergeUnifiedTasks([], observedSnapshot(observedRow()));
  assert.equal(task?.title, "Timer 13m");
  assert.equal(task?.subtitle, "Check build");
});

test("observed kind labels prefer structured kinds and support legacy schedule aliases", () => {
  for (const [task_kind, label] of [
    ["timer", "Scheduled timer"], ["cron", "Scheduled cron"], ["command", "Background command"],
    ["daemon", "Background daemon"], ["workflow", "Workflow"], ["swarm", "Swarm"], ["subagent", "Subagent"],
  ] as const) {
    assert.equal(observedTaskKindLabel(observedRow({ task_kind, aliases: ["schedule:old"] })), label);
  }
  assert.equal(observedTaskKindLabel(observedRow({ task_kind: null, aliases: ["schedule:old"] })), "Scheduled timer");
  assert.equal(observedTaskKindLabel(observedRow({ task_kind: null, task_id: "schedule:old" })), "Scheduled timer");
  assert.equal(observedTaskKindLabel(observedRow({ task_kind: null })), null);
  assert.equal(observedTaskKindLabel(observedRow({ source: "other" })), null);
});
