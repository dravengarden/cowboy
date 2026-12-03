import { expect, test } from "bun:test";
import { createPerformanceMonitor, noopPerformanceMonitor } from "../services/performanceMonitor";
import { beginSessionSwitch, recordSessionSwitchCommit } from "./useSessionSwitchMonitoring";

test("one operation records each committed milestone only for the accepted target", () => {
  let now = 0;
  const monitor = createPerformanceMonitor(() => now);
  const pick = beginSessionSwitch(monitor, "mobile", "a", "b")!;
  now = 5;
  recordSessionSwitchCommit(monitor, "b", true);
  pick.accept();
  now = 10;
  recordSessionSwitchCommit(monitor, "a", true);
  recordSessionSwitchCommit(monitor, "b", false);
  expect(beginSessionSwitch(monitor, "mobile", "b", "b")).toBeUndefined();
  now = 35;
  recordSessionSwitchCommit(monitor, "b", true);
  recordSessionSwitchCommit(monitor, "b", true);
  expect(monitor.drain()).toEqual({
    samples: [{
      version: 1,
      operation: "session.switch",
      surface: "mobile",
      outcome: "completed",
      durationMs: 35,
      milestones: { transcript_shell_committed: 10, history_committed: 35 },
    }],
    dropped: 0,
  });
});

test("superseded and rejected picks cannot complete via stale callbacks", () => {
  const monitor = createPerformanceMonitor();
  const first = beginSessionSwitch(monitor, "desktop", "a", "b")!;
  const second = beginSessionSwitch(monitor, "desktop", "a", "c")!;
  first.accept();
  first.fail();
  recordSessionSwitchCommit(monitor, "b", true);
  second.fail();
  recordSessionSwitchCommit(monitor, "c", true);
  expect(monitor.drain().samples.map(({ outcome }) => outcome)).toEqual(["superseded", "failed"]);
});

test("disabled, current-session and Draft picks emit no sample", () => {
  const monitor = createPerformanceMonitor();
  expect(beginSessionSwitch(noopPerformanceMonitor, "desktop", "a", "b")).toBeUndefined();
  expect(beginSessionSwitch(monitor, "desktop", "a", "a")).toBeUndefined();
  expect(beginSessionSwitch(monitor, "desktop", "a", "draft:b")).toBeUndefined();
  expect(monitor.drain()).toEqual({ samples: [], dropped: 0 });
});

test("completed samples are bounded and discarded samples are counted", () => {
  const monitor = createPerformanceMonitor();
  for (let i = 0; i < 130; i++) {
    const handle = monitor.begin("session.switch", "tablet")!;
    monitor.end(handle, "completed");
  }
  const batch = monitor.drain();
  expect(batch.samples).toHaveLength(128);
  expect(batch.dropped).toBe(2);
  expect(monitor.drain()).toEqual({ samples: [], dropped: 0 });
});
