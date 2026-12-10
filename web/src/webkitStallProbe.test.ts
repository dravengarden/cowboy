import { expect, test } from "bun:test";
import { createWebKitStallProbe } from "./webkitStallProbe";
import { createPerformanceMonitor, recordMainThreadStall } from "./services/performanceMonitor";
import { encodePerformanceBatch } from "./performanceOtlp";
import { OTLP_MAX_BODY } from "./otelTransport";
import type { StallContext } from "./stallContext";

function fixture() {
  let now = 0;
  let visible = true;
  let id = 0;
  const timers = new Map<number, () => void>();
  const frames = new Map<number, () => void>();
  const samples: { duration: number; context: StallContext }[] = [];
  const probe = createWebKitStallProbe(
    {
      now: () => now,
      visible: () => visible,
      timer(callback, delay) {
        expect(delay).toBe(100);
        timers.set(++id, callback);
        return id;
      },
      cancelTimer: (key) => timers.delete(key),
      frame(callback) {
        frames.set(++id, callback);
        return id;
      },
      cancelFrame: (key) => frames.delete(key),
    },
    (_start, duration, context) => samples.push({ duration, context }),
  );
  function run(queue: Map<number, () => void>, elapsed: number) {
    now += elapsed;
    const pending = [...queue.values()];
    queue.clear();
    for (const callback of pending) callback();
  }
  return {
    probe,
    timers,
    frames,
    samples,
    tick: (elapsed: number) => run(timers, elapsed),
    frame: (elapsed: number) => run(frames, elapsed),
    hide() {
      visible = false;
      probe.suspend();
    },
    show() {
      visible = true;
      probe.resume();
    },
  };
}

test("PERF-CI-14: one heartbeat per 100ms, no idle frames, no hidden work", () => {
  const f = fixture();
  for (let i = 0; i < 100; i++) {
    expect(f.timers.size).toBe(1);
    expect(f.frames.size).toBe(0);
    f.tick(100);
  }
  expect(f.samples).toHaveLength(0);
  f.probe.activity("scroll");
  for (let i = 0; i < 50; i++) f.frame(16);
  expect(f.frames.size).toBe(0);
  f.hide();
  expect(f.frames.size + f.timers.size).toBe(0);
  f.tick(5000);
  f.show();
  f.tick(100);
  expect(f.samples).toHaveLength(0);
  f.probe.stop();
  expect(f.frames.size + f.timers.size).toBe(0);
});

test("PERF-CI-14: overlapping frame and heartbeat count once with bounded context", () => {
  const f = fixture();
  f.probe.activity("typing");
  f.probe.stream();
  f.probe.commit(78);
  for (let i = 0; i < 100; i++) f.probe.message();
  f.frame(650);
  f.tick(0);
  expect(f.samples).toEqual([
    {
      duration: 650,
      context: {
        interaction: "typing",
        mounted: "50-199",
        ws_messages: "20+",
        react_commits: "1-4",
        stream: "active",
        visibility: "visible",
        detector: "frame_gap",
      },
    },
  ]);
  f.probe.stop();
});

test("PERF-CI-14: stall buffer and worst-case attributed batch fit transport cap", () => {
  const monitor = createPerformanceMonitor();
  const f = fixture();
  f.tick(650);
  const context = f.samples[0]!.context;
  for (let i = 0; i < 40; i++) {
    recordMainThreadStall(monitor, 11000, 550, "mobile", {
      ...context,
      interaction: i % 2 ? "typing" : "scroll",
      mounted: i % 3 === 0 ? "0" : i % 3 === 1 ? "1-49" : "200+",
      ws_messages: i % 5 === 0 ? "20+" : i % 5 === 1 ? "1-4" : "0",
    });
  }
  expect(monitor.pending).toBe(32);
  expect(monitor.coverage("main_thread_stall").droppedBuffer).toBe(8);
  const { samples } = monitor.drain(16);
  const batch = encodePerformanceBatch(
    "main_thread_stall",
    samples,
    {
      surface: "mobile",
      engine: "webkit",
      platform: "ios",
      build: "cowboy-v1234",
    },
    {
      page: "12345678-1234-4234-8234-123456789012",
      sequence: 1,
      previous: { begun: 0, ended: 0, droppedActive: 0, droppedBuffer: 0, pending: 0 },
      current: monitor.coverage("main_thread_stall"),
      fromMs: 1,
      toMs: 2,
    },
  );
  expect(batch.bytes!.byteLength).toBeLessThanOrEqual(OTLP_MAX_BODY);
  f.probe.stop();
});
