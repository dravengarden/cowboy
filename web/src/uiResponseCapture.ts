import {
  installUiResponsePort,
  type UiResponseKind,
  type UiResponseTrigger,
} from "@cowboy/app-shell";
import type {
  PerformanceHandle,
  PerformanceMonitor,
  PerformanceOutcome,
  PerformanceSurface,
} from "./services/performanceMonitor";
import { noteStallInteraction, setUiResponsePending } from "./stallContext";

export const UI_RESPONSE_TIMEOUT_MS = 5000;
interface Input {
  at: number;
  trigger: UiResponseTrigger;
}
interface Pending {
  input: Input;
  handle: PerformanceHandle;
  kind: UiResponseKind;
  frame?: number;
  timeout?: number;
}

interface ResponseClock {
  now(): number;
  visible(): boolean;
  frame(callback: () => void): number;
  cancelFrame(id: number): void;
  timer(callback: () => void, delay: number): number;
  cancelTimer(id: number): void;
}

export { isUiResponsePending } from "./stallContext";

/** Only correlated trusted input is retained, never targets or key values.
 * One candidate and one operation per page, bounded to a five-second window.
 * A presentation commit arms two frames (the first permits paint, the next
 * observes that opportunity). It is not a hardware-display timestamp. */
export function createUiResponseCapture(
  monitor: PerformanceMonitor,
  surface: PerformanceSurface,
  clock: ResponseClock,
) {
  let input: Input | undefined;
  let pending: Pending | undefined;
  function finish(outcome: PerformanceOutcome): void {
    const sample = pending;
    pending = undefined;
    setUiResponsePending(false);
    if (!sample) return;
    if (sample.frame !== undefined) clock.cancelFrame(sample.frame);
    if (sample.timeout !== undefined) clock.cancelTimer(sample.timeout);
    const duration = Math.max(0, clock.now() - sample.input.at);
    if (outcome === "completed") monitor.mark(sample.handle, "paint", duration);
    monitor.end(sample.handle, outcome, duration);
  }
  function trusted(event: Event): void {
    if (
      !event.isTrusted ||
      !clock.visible() ||
      (event as KeyboardEvent).isComposing ||
      !["keydown", "pointerup", "touchend"].includes(event.type)
    )
      return;
    const trigger: UiResponseTrigger =
      event.type === "keydown"
        ? "key"
        : event.type === "touchend" || (event as PointerEvent).pointerType === "touch"
          ? "touch"
          : "pointer";
    if (
      !Number.isFinite(event.timeStamp) ||
      event.timeStamp < 0 ||
      event.timeStamp > clock.now() + 1
    )
      return;
    if (
      input &&
      (input.at === event.timeStamp ||
        (input.trigger === "touch" &&
          trigger === "touch" &&
          Math.abs(input.at - event.timeStamp) <= 50))
    )
      return;
    finish("superseded");
    input = { at: event.timeStamp, trigger };
  }
  function claim(kind: UiResponseKind, event?: Event, painted = true): void {
    if (event) {
      if (!event.isTrusted || (event as KeyboardEvent).isComposing) return;
      trusted(event);
    }
    if (!input || !clock.visible() || clock.now() - input.at > UI_RESPONSE_TIMEOUT_MS) return;
    if (!pending) {
      const handle = monitor.begin("ui.response", surface);
      if (!handle) return;
      pending = { input, handle, kind };
      setUiResponsePending(true);
      pending.timeout = clock.timer(
        () => {
          finish("timeout");
          input = undefined;
        },
        Math.max(0, UI_RESPONSE_TIMEOUT_MS - (clock.now() - input.at)),
      );
    }
    // Stronger presentation claims replace generic action classification.
    if (pending.kind !== "overlay" && (kind === "overlay" || kind === "view")) pending.kind = kind;
    monitor.attributeUiResponse?.(pending.handle, { kind: pending.kind, trigger: input.trigger });
    noteStallInteraction("ui_response");
    if (!painted || pending.frame !== undefined) return;
    pending.frame = clock.frame(() => {
      if (!pending) return;
      pending.frame = clock.frame(() => {
        finish(clock.visible() ? "completed" : "cancelled");
        input = undefined;
      });
    });
  }
  return {
    trusted,
    present: (kind: UiResponseKind, event?: Event) => claim(kind, event),
    expect: (kind: UiResponseKind, event: Event) => claim(kind, event, false),
    cancel() {
      finish("cancelled");
      input = undefined;
    },
  };
}

export function startUiResponseCapture(
  monitor: PerformanceMonitor,
  surface: PerformanceSurface,
): () => void {
  const capture = createUiResponseCapture(monitor, surface, {
    now: () => performance.now(),
    visible: () => document.visibilityState === "visible",
    frame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (id) => cancelAnimationFrame(id),
    timer: (callback, delay) => window.setTimeout(callback, delay),
    cancelTimer: (id) => window.clearTimeout(id),
  });
  const uninstall = installUiResponsePort(capture);
  const events = ["keydown", "pointerup", "touchend"] as const;
  for (const event of events)
    window.addEventListener(event, capture.trusted, { capture: true, passive: true });
  document.addEventListener("visibilitychange", capture.cancel);
  window.addEventListener("pagehide", capture.cancel);
  return () => {
    uninstall();
    capture.cancel();
    for (const event of events) window.removeEventListener(event, capture.trusted, true);
    document.removeEventListener("visibilitychange", capture.cancel);
    window.removeEventListener("pagehide", capture.cancel);
  };
}
