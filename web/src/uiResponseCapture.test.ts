import { expect, test } from "bun:test";
import { createUiResponseCapture, isUiResponsePending } from "./uiResponseCapture";
import { createPerformanceMonitor } from "./services/performanceMonitor";

function fixture() {
  let now = 100;
  let id = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  const monitor = createPerformanceMonitor(() => now);
  const capture = createUiResponseCapture(monitor, "desktop", {
    now: () => now,
    visible: () => true,
    frame(callback) {
      frames.set(++id, callback);
      return id;
    },
    cancelFrame: (key) => frames.delete(key),
    timer(callback) {
      timers.set(++id, callback);
      return id;
    },
    cancelTimer: (key) => timers.delete(key),
  });
  const event = (at: number, trusted = true) =>
    ({
      type: "keydown",
      timeStamp: at,
      isTrusted: trusted,
      isComposing: false,
      get target() {
        throw Error("must not inspect target or DOM");
      },
    }) as unknown as Event;
  return {
    capture,
    monitor,
    frames,
    timers,
    event,
    advance(ms: number) {
      now += ms;
    },
    frame() {
      now += 16;
      const queued = [...frames.values()];
      frames.clear();
      queued.forEach((cb) => cb());
    },
  };
}

test("PERF-CI-15: unclaimed input uses no timer/frame; one response uses two frames and one timeout", () => {
  const f = fixture();
  for (let i = 0; i < 100; i++) {
    f.capture.trusted(f.event(100 + i));
    f.advance(1);
  }
  expect(f.frames.size + f.timers.size).toBe(0);
  expect(f.monitor.pending).toBe(0);
  f.capture.expect("overlay", f.event(200));
  expect(isUiResponsePending()).toBe(true);
  expect(f.frames.size).toBe(0);
  expect(f.timers.size).toBe(1);
  f.advance(120);
  f.capture.present("overlay");
  for (let i = 0; i < 10; i++) f.capture.present("overlay");
  expect(f.frames.size).toBe(1);
  f.frame();
  expect(f.frames.size).toBe(1);
  f.frame();
  expect(f.frames.size + f.timers.size).toBe(0);
  expect(isUiResponsePending()).toBe(false);
  const { samples } = f.monitor.drain();
  expect(samples).toEqual([
    {
      version: 1,
      operation: "ui.response",
      surface: "desktop",
      outcome: "completed",
      durationMs: 152,
      milestones: { paint: 152 },
      uiResponse: { kind: "overlay", trigger: "key" },
    },
  ]);
});

test("PERF-CI-15: superseded, synthetic and hidden/cancelled response lifecycle stays bounded", () => {
  const f = fixture();
  f.capture.present("action", f.event(100, false));
  expect(f.frames.size + f.timers.size).toBe(0);
  f.capture.present("action", f.event(100));
  f.advance(1);
  f.capture.trusted(f.event(101));
  expect(f.frames.size + f.timers.size).toBe(0);
  f.capture.expect("overlay", f.event(101));
  f.capture.cancel();
  expect(f.frames.size + f.timers.size).toBe(0);
  expect(f.monitor.drain().samples.map((s) => s.outcome)).toEqual(["superseded", "cancelled"]);
});
