import { expect, test } from "bun:test";
import { encodePerformanceBatch } from "./performanceOtlp";
import { createPerformanceMonitor } from "./services/performanceMonitor";

test("an OTLP batch contains one local operation with a stable coverage snapshot", () => {
  let now = 0;
  const monitor = createPerformanceMonitor(() => now);
  const previous = monitor.coverage("transcript.scrollback");
  const handle = monitor.begin("transcript.scrollback", "desktop")!;
  now = 123;
  monitor.mark(handle, "scrollback_page_applied");
  now = 167;
  monitor.end(handle, "completed");
  const { samples } = monitor.drain();
  const { bytes, points } = encodePerformanceBatch("transcript.scrollback", samples, {
    surface: "desktop", engine: "blink", platform: "web", build: "cowboy-v1796290000000",
  }, {
    page: "b04e5a9b-27db-4b4b-b969-5fe9c33ca1f9", sequence: 1, previous,
    current: monitor.coverage("transcript.scrollback"), fromMs: 1000, toMs: 2000,
  });
  const wire = new TextDecoder().decode(bytes);
  expect(points).toBe(3);
  for (const label of ["mount_wait", "sequence", "begun", "ended", "dropped_buffer", "pending", "blink"]) {
    expect(wire).toContain(label);
  }
  expect(wire).not.toContain("session_switch");
  expect(wire).not.toContain("long_tasks");
});

test("buffer saturation preserves counters and a separate capacity for each operation", () => {
  const monitor = createPerformanceMonitor(() => 123);
  for (let i = 0; i < 40; i++) {
    monitor.end(monitor.begin("session.switch", "desktop")!, "completed");
  }
  monitor.end(monitor.begin("transcript.scrollback", "desktop")!, "completed");
  expect(monitor.coverage("session.switch")).toEqual({
    begun: 40, ended: 40, droppedActive: 0, droppedBuffer: 8, pending: 32,
  });
  expect(monitor.coverage("transcript.scrollback")).toEqual({
    begun: 1, ended: 1, droppedActive: 0, droppedBuffer: 0, pending: 1,
  });
  const batch = monitor.drain(16);
  expect(batch.samples).toHaveLength(16);
  expect(monitor.coverage("session.switch").pending).toBe(16);
});
