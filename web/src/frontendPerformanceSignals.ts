import { noteStallStream } from "./stallContext";
import type { PerformanceEngine } from "./frontendPerformancePolicy";
import type { PerformanceHandle, PerformanceMonitor, PerformanceSurface } from "./services/performanceMonitor";

const INPUT_SAMPLE_EVERY = 20;
const INPUT_MAX_INTERVAL_MS = 1000;
const STREAM_WINDOW_MS = 4000;
const STREAM_ACTIVITY_MS = 750;
const PROMPT = "[data-desktop-region='prompt.composer'], [data-mobile-editor-area]";

function isPromptTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(PROMPT) !== null;
}

function canObserve(type: string): boolean {
  return typeof PerformanceObserver !== "undefined" &&
    PerformanceObserver.supportedEntryTypes?.includes(type) === true;
}

function observePrompt(monitor: PerformanceMonitor, surface: PerformanceSurface, includeInputDelay: boolean): () => void {
  let eventTiming = canObserve("event");
  let inputs = 0;
  let lastKey = -Infinity;
  let lastSample = -Infinity;
  let frame: number | undefined;
  let handle: PerformanceHandle | undefined;
  const onInput = (event: Event): void => {
    if (!(event instanceof InputEvent) || (!eventTiming && !event.isComposing && event.timeStamp - lastKey < 100) || !event.isTrusted || !isPromptTarget(event.target) ||
        document.visibilityState !== "visible") return;
    if (++inputs % INPUT_SAMPLE_EVERY !== 0 || handle ||
        event.timeStamp - lastSample < INPUT_MAX_INTERVAL_MS) return;
    handle = monitor.begin("prompt.input", surface) ?? undefined;
    if (!handle) return;
    lastSample = event.timeStamp;
    const composing = event.isComposing || event.inputType === "insertCompositionText";
    frame = requestAnimationFrame(() => {
      if (!handle) return;
      const duration = Math.max(0, performance.now() - lastSample);
      monitor.mark(handle, composing ? "ime_frame" : "typing_frame", duration);
      monitor.end(handle, "completed", duration);
      frame = undefined;
      handle = undefined;
    });
  };
  const cancel = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (handle) monitor.end(handle, "cancelled");
    frame = undefined;
    handle = undefined;
  };
  // Event Timing is absent on WebKit. Sample trusted composer keydown (and
  // composing input for IMEs that emit no keydown) to the next frame.
  const onKey = (event: KeyboardEvent): void => {
    if (eventTiming || !event.isTrusted || !isPromptTarget(event.target) ||
        document.visibilityState !== "visible") return;
    lastKey = event.timeStamp;
    if (++inputs % INPUT_SAMPLE_EVERY !== 0 ||
        handle || event.timeStamp - lastSample < INPUT_MAX_INTERVAL_MS) return;
    handle = monitor.begin("prompt.input", surface) ?? undefined;
    if (!handle) return;
    lastSample = event.timeStamp;
    const composing = event.isComposing;
    frame = requestAnimationFrame(() => {
      if (!handle) return;
      const duration = Math.max(0, performance.now() - lastSample);
      monitor.mark(handle, composing ? "ime_frame" : "typing_frame", duration);
      monitor.end(handle, "completed", duration);
      handle = undefined;
      frame = undefined;
    });
  };
  document.addEventListener("input", onInput, { capture: true, passive: true });
  document.addEventListener("visibilitychange", cancel);
  let events: PerformanceObserver | undefined;
  if (eventTiming) {
    try {
      events = new PerformanceObserver((list) => {
        if (document.visibilityState !== "visible") return;
        for (const timing of list.getEntries().slice(0, 16) as PerformanceEventTiming[]) {
          if (timing.name !== "keydown" || timing.duration < 50 || !isPromptTarget(timing.target)) continue;
          const sample = monitor.begin("prompt.long_input", surface);
          if (!sample) break;
          monitor.mark(sample, "event_timing", timing.duration);
          const delay = timing.processingStart - timing.startTime;
          if (includeInputDelay && Number.isFinite(delay) && delay >= 0) monitor.mark(sample, "input_delay", delay);
          monitor.end(sample, "completed", timing.duration);
        }
      });
      events.observe({ type: "event", durationThreshold: 48 } as PerformanceObserverInit);
    } catch {
      events?.disconnect();
      eventTiming = false;
    }
  }
  if (!eventTiming) document.addEventListener("keydown", onKey, { capture: true, passive: true });
  return () => {
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("visibilitychange", cancel);
    events?.disconnect();
    cancel();
  };
}

let activeChunkObserver: (() => void) | undefined;

/** The stream ingress already knows which session is on screen; no content,
 * identifiers or replayed history enter the performance collector. */
export function observeActiveTranscriptChunk(): void {
  noteStallStream();
  activeChunkObserver?.();
}

interface LongFrame extends PerformanceEntry {
  scripts?: readonly { duration: number }[];
}

function observeStream(
  monitor: PerformanceMonitor, surface: PerformanceSurface, engine: PerformanceEngine,
): () => void {
  const longFrames = canObserve("long-animation-frame");
  if (!longFrames && engine !== "webkit") return () => {};
  let handle: PerformanceHandle | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let began = 0;
  let lastChunk = 0;
  let peak = 0;
  let scriptPeak = 0;
  const finish = (outcome: "completed" | "cancelled"): void => {
    if (timer !== undefined) clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    timer = undefined;
    frame = undefined;
    if (!handle) return;
    if (outcome === "completed") {
      monitor.mark(handle, longFrames ? "peak_long_animation_frame" : "peak_webkit_frame_gap", peak);
      if (longFrames) monitor.mark(handle, "peak_attributed_script", scriptPeak);
    }
    monitor.end(handle, outcome);
    handle = null;
  };
  const observer = longFrames ? new PerformanceObserver((list) => {
    if (!handle || document.visibilityState !== "visible") return;
    for (const entry of list.getEntries().slice(0, 16) as LongFrame[]) {
      if (entry.startTime < began || entry.startTime > lastChunk + STREAM_ACTIVITY_MS) continue;
      peak = Math.max(peak, entry.duration);
      for (const script of entry.scripts?.slice(0, 16) ?? []) {
        scriptPeak = Math.max(scriptPeak, script.duration);
      }
    }
  }) : undefined;
  observer?.observe({ type: "long-animation-frame" });
  const armFrame = (): void => {
    let previous = performance.now();
    const tick = (at: number): void => {
      frame = undefined;
      peak = Math.max(peak, at - previous);
      previous = at;
      if (at < lastChunk + STREAM_ACTIVITY_MS) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };
  const chunk = (): void => {
    if (document.visibilityState !== "visible") return;
    lastChunk = performance.now();
    if (handle) {
      if (!longFrames && frame === undefined) armFrame();
      return;
    }
    handle = monitor.begin("transcript.stream", surface);
    if (!handle) return;
    began = lastChunk;
    peak = 0;
    scriptPeak = 0;
    timer = setTimeout(() => finish("completed"), STREAM_WINDOW_MS);
    if (!longFrames) armFrame();
  };
  const cancel = (): void => finish("cancelled");
  activeChunkObserver = chunk;
  document.addEventListener("visibilitychange", cancel);
  return () => {
    if (activeChunkObserver === chunk) activeChunkObserver = undefined;
    document.removeEventListener("visibilitychange", cancel);
    observer?.disconnect();
    cancel();
  };
}

export function startFrontendPerformanceSignals(
  monitor: PerformanceMonitor, surface: PerformanceSurface, engine: PerformanceEngine, includeInputDelay = false,
): () => void {
  const stopPrompt = observePrompt(monitor, surface, includeInputDelay);
  const stopStream = observeStream(monitor, surface, engine);
  return () => {
    stopPrompt();
    stopStream();
  };
}
