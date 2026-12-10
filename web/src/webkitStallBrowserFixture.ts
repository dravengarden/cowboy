// Isolated WebKitGTK microbenchmark, not the product or physical iOS lab.
import { presentUiResponse } from "@cowboy/app-shell";
import { startMainThreadStallCapture } from "./mainThreadStalls";
import { OtlpTransport } from "./otelTransport";
import { startPerformanceCapture } from "./performanceCapture";
import { createPerformanceMonitor } from "./services/performanceMonitor";
import {
  noteStallCommit,
  noteStallInteraction,
  noteStallMessage,
  noteStallStream,
} from "./stallContext";
import { startWebKitStallProbe } from "./webkitStallProbe";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const p95 = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * 0.95)];

export async function webkitStallTrial(enabled: boolean) {
  const monitor = createPerformanceMonitor();
  let check = () => {};
  let uiCheck = () => {};
  let observed = 0;
  let uploads = 0;
  let uiUploads = 0;
  const legacy = enabled ? undefined : setInterval(() => performance.now(), 100);
  const transport = () =>
    new OtlpTransport(async () => {
      uploads++;
      return new Response(null, { status: 200 });
    });
  const capture = enabled
    ? startMainThreadStallCapture({
        engine: "webkit",
        platform: "macos",
        surface: "desktop",
        admitted: () => true,
        onRefused: () => {},
        scheduleCheck: (callback) => {
          check = callback;
          return () => {};
        },
        transport: transport(),
      })
    : undefined;
  const uiCapture = enabled
    ? startPerformanceCapture({
        monitor,
        engine: "webkit",
        platform: "macos",
        surface: "desktop",
        uiResponse: true,
        scheduleCheck: (callback) => {
          uiCheck = callback;
          return () => {};
        },
        transport: new OtlpTransport(async () => {
          uiUploads++;
          return new Response(null, { status: 200 });
        }),
      })
    : undefined;
  const stop = enabled
    ? startWebKitStallProbe((start, duration, context) => {
        observed++;
        capture!.record(start, duration, context);
      })
    : undefined;
  const host = document.querySelector("#host")!;
  const result = document.querySelector("#result")!;
  const trigger = document.querySelector("#trigger")!;
  const key = (event: Event) => {
    result.textContent = "Visible result";
    presentUiResponse("overlay", event);
  };
  trigger.addEventListener("keydown", key);
  const frames: number[] = [];
  const delays: number[] = [];
  let previous = performance.now();
  let raf = 0;
  const measure = () => {
    const now = performance.now();
    frames.push(now - previous);
    previous = now;
    raf = requestAnimationFrame(measure);
  };
  raf = requestAnimationFrame(measure);
  try {
    for (let i = 0; i < 70; i++) {
      const due = performance.now() + 20;
      await sleep(20);
      delays.push(Math.max(0, performance.now() - due));
      noteStallInteraction(i % 2 ? "typing" : "scroll");
      noteStallMessage();
      noteStallStream();
      noteStallCommit(100);
      host.textContent = String(i);
      // A known 80ms task tests detector correctness, not product latency.
      if (i === 20) {
        const end = performance.now() + 80;
        while (performance.now() < end) {}
      }
    }
    await sleep(850);
    // A late quiet timer deliberately refuses serialization; give each arm
    // the same three check opportunities, never force a deadline.
    for (let i = 0; i < 3; i++) {
      check();
      uiCheck();
      await sleep(1200);
    }
    return {
      enabled,
      observed,
      uploads,
      uiUploads,
      uiBegun: monitor.coverage("ui.response").begun,
      frameP95: p95(frames),
      timerP95: p95(delays),
      gaps50: frames.filter((gap) => gap >= 50).length,
      idle: typeof requestIdleCallback,
      visible: document.visibilityState,
    };
  } finally {
    trigger.removeEventListener("keydown", key);
    cancelAnimationFrame(raf);
    stop?.();
    capture?.stop();
    uiCapture?.stop();
    if (legacy !== undefined) clearInterval(legacy);
  }
}
Object.assign(globalThis, { webkitStallTrial });
