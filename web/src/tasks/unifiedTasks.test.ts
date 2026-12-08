import { test } from "bun:test";
import { strict as assert } from "node:assert";
import type { TaskRow, TaskStatus } from "../api/sessionTasks";
import { formatCountdown, observedTaskNeedsClock, observedTaskTimeLabel } from "./unifiedTasks";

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
