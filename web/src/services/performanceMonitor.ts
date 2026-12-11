import type { UiResponseLabels } from "../uiResponseLabels";
import type { StallContext } from "../stallContext";
export const performanceBounds = [
  0.005, 0.01, 0.016, 0.033, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25,
  0.3, 0.4, 0.5, 0.75, 1, 2.5, 5, 10, 30, 60, 120,
];

export interface PerformanceOperationDefinition {
  readonly metric: string;
  readonly label: string;
  readonly milestones: Readonly<Record<string, string>>;
  readonly intervalsToEnd?: Readonly<Record<string, string>>;
}

/** Versioned product measurements. Milestones describe application work. */
export const performanceOperations = {
  "main_thread_stall": {
    metric: "cowboy.client.performance.main_thread_stall.duration",
    label: "Main-thread stall",
    milestones: { boot: "boot", active: "active", context: "context", observed: "observed" },
  },
  "ui.response": { metric: "cowboy.client.performance.ui_response.duration", label: "UI response", milestones: { paint: "paint", ready: "ready" } },
  "session.switch": {
    metric: "cowboy.client.performance.session_switch.duration",
    label: "Session switch",
    milestones: {
      transcript_shell_committed: "shell",
      first_screen_rows_committed: "first_screen",
      history_committed: "history",
    },
  },
  "transcript.scrollback": {
    metric: "cowboy.client.performance.transcript_scrollback.duration",
    label: "Transcript scrollback",
    milestones: { scrollback_page_applied: "page" },
    intervalsToEnd: { scrollback_page_applied: "mount_wait" },
  },
  "prompt.input": {
    metric: "cowboy.client.performance.prompt_input.duration",
    label: "Prompt input",
    milestones: { typing_frame: "typing_frame", ime_frame: "ime_frame" },
  },
  "prompt.long_input": {
    metric: "cowboy.client.performance.prompt_long_input.duration",
    label: "Long Prompt input",
    milestones: { event_timing: "event_timing", input_delay: "input_delay" },
  },
  "transcript.stream": {
    metric: "cowboy.client.performance.transcript_stream.duration",
    label: "Visible Transcript stream",
    milestones: {
      peak_long_animation_frame: "peak_long_animation_frame",
      peak_attributed_script: "peak_attributed_script",
      peak_webkit_frame_gap: "peak_webkit_frame_gap",
    },
  },
} as const satisfies Readonly<Record<string, PerformanceOperationDefinition>>;

export type PerformanceOperation = keyof typeof performanceOperations;
export type PerformanceMilestone = {
  [Operation in PerformanceOperation]: keyof (typeof performanceOperations)[Operation]["milestones"];
}[PerformanceOperation];
export type PerformanceOutcome = "completed" | "superseded" | "failed" | "cancelled" | "timeout";
export type PerformanceSurface = "desktop" | "mobile" | "tablet";
export type PerformanceSource = "memory" | "replica" | "network" | "unknown";
export type PerformanceHandle = object;

export interface PerformanceMonitor {
  readonly enabled: boolean;
  begin(operation: PerformanceOperation, surface: PerformanceSurface): PerformanceHandle | null;
  mark(handle: PerformanceHandle, milestone: PerformanceMilestone, measuredMs?: number): void;
  attributeSource(handle: PerformanceHandle, source: PerformanceSource): void;
  end(handle: PerformanceHandle, outcome: PerformanceOutcome, measuredMs?: number): void;
  attributeUiResponse?(handle: PerformanceHandle, labels: UiResponseLabels): void;
  attributeStall?(handle: PerformanceHandle, context: StallContext): void;
  reset(): void;
}

export interface PerformanceSample {
  readonly version: 1;
  readonly operation: PerformanceOperation;
  readonly surface: PerformanceSurface;
  readonly outcome: PerformanceOutcome;
  readonly durationMs: number;
  readonly source?: PerformanceSource;
  readonly stallContext?: StallContext;
  readonly uiResponse?: UiResponseLabels;
  readonly milestones: Readonly<Partial<Record<PerformanceMilestone, number>>>;
}

export const noopPerformanceMonitor: PerformanceMonitor = {
  enabled: false,
  begin: () => null,
  mark() {},
  attributeSource() {},
  end() {},
  reset() {},
};

/** The pilot is deliberately memory-only. Read and drain it off the interaction path. */
export interface BufferedPerformanceMonitor extends PerformanceMonitor {
  readonly pending: number;
  readonly revision: number;
  coverage(operation: PerformanceOperation): PerformanceCoverage;
  pendingFor(operation: PerformanceOperation): number;
  drain(
    limit?: number,
    operation?: PerformanceOperation,
  ): { samples: PerformanceSample[]; dropped: number };
  /** Reject new measurements in a signed-out provider lifetime. */
  seal(): void;
}

export interface PerformanceCoverage {
  begun: number;
  ended: number;
  droppedActive: number;
  droppedBuffer: number;
  pending: number;
}

const MAX_ACTIVE = 32;
const MAX_PENDING_PER_OPERATION = 32;
const operations = Object.keys(performanceOperations) as PerformanceOperation[];

/** Take one operation's oldest completed samples, preserving the order and
 * independent capacity of every other operation. Only idle drains scan. */
function takeSamples(
  samples: PerformanceSample[],
  limit: number,
  operation?: PerformanceOperation,
): PerformanceSample[] {
  if (operation === undefined) return samples.splice(0, limit);
  const batch: PerformanceSample[] = [];
  let remaining = 0;
  for (const sample of samples) {
    if (sample.operation === operation && batch.length < limit) batch.push(sample);
    else samples[remaining++] = sample;
  }
  samples.length = remaining;
  return batch;
}

export function createPerformanceMonitor(
  now = () => performance.now(),
): BufferedPerformanceMonitor {
  const active = new Map<
    PerformanceHandle,
    {
      operation: PerformanceOperation;
      surface: PerformanceSurface;
      started: number;
      source?: PerformanceSource;
      stallContext?: StallContext;
      uiResponse?: UiResponseLabels;
      milestones: Partial<Record<PerformanceMilestone, number>>;
    }
  >();
  const samples: PerformanceSample[] = [];
  const stats = Object.fromEntries(
    operations.map((operation) => [
      operation,
      { begun: 0, ended: 0, droppedActive: 0, droppedBuffer: 0, pending: 0 },
    ]),
  ) as Record<PerformanceOperation, PerformanceCoverage>;
  const queueSizes = new Map<PerformanceOperation, number>();
  let revision = 0;
  let dropped = 0;
  let sealed = false;
  return {
    get enabled() {
      return !sealed;
    },
    seal() {
      sealed = true;
    },
    get pending() {
      return samples.length;
    },
    get revision() {
      return revision;
    },
    coverage(operation) {
      return { ...stats[operation] };
    },
    pendingFor(operation) {
      return queueSizes.get(operation) ?? 0;
    },
    begin(operation, surface) {
      if (sealed) return null;
      revision++;
      const counters = stats[operation];
      counters.begun++;
      if (active.size >= MAX_ACTIVE) {
        dropped++;
        counters.droppedActive++;
        return null;
      }
      counters.pending++;
      const handle = {};
      active.set(handle, { operation, surface, started: now(), milestones: {} });
      return handle;
    },
    mark(handle, milestone, measuredMs) {
      const entry = active.get(handle);
      if (!entry || !Object.hasOwn(performanceOperations[entry.operation].milestones, milestone))
        return;
      entry.milestones[milestone] ??= measuredMs ?? now() - entry.started;
    },
    attributeSource(handle, source) {
      const entry = active.get(handle);
      // The first usable source wins. Refreshing a replica with live history
      // is a separate event and does not change the original switch latency.
      if (entry?.operation === "session.switch") entry.source ??= source;
    },
    attributeUiResponse(handle, labels) {
      const entry = active.get(handle);
      if (entry?.operation === "ui.response") entry.uiResponse = labels;
    },
    attributeStall(handle, context) {
      const entry = active.get(handle);
      if (entry?.operation === "main_thread_stall") entry.stallContext = context;
    },
    end(handle, outcome, measuredMs) {
      const entry = active.get(handle);
      if (!entry) return;
      active.delete(handle);
      revision++;
      const counters = stats[entry.operation];
      counters.ended++;
      const queueSize = queueSizes.get(entry.operation) ?? 0;
      if (queueSize >= MAX_PENDING_PER_OPERATION) {
        dropped++;
        counters.droppedBuffer++;
        counters.pending--;
        return;
      }
      queueSizes.set(entry.operation, queueSize + 1);
      samples.push({
        version: 1,
        operation: entry.operation,
        surface: entry.surface,
        outcome,
        durationMs: measuredMs ?? now() - entry.started,
        milestones: entry.milestones,
        ...(entry.source ? { source: entry.source } : {}),
        ...(entry.stallContext ? { stallContext: entry.stallContext } : {}),
        ...(entry.uiResponse ? { uiResponse: entry.uiResponse } : {}),
      });
    },
    reset() {
      active.clear();
      samples.length = 0;
      queueSizes.clear();
      for (const counters of Object.values(stats)) counters.pending = 0;
      dropped = 0;
    },
    drain(limit = samples.length, operation) {
      const batch = { samples: takeSamples(samples, limit, operation), dropped };
      for (const { operation } of batch.samples) {
        queueSizes.set(operation, (queueSizes.get(operation) ?? 1) - 1);
        stats[operation].pending--;
      }
      dropped = 0;
      return batch;
    },
  };
}

export const MAIN_THREAD_STALL_THRESHOLD_MS = 50;
const MAIN_THREAD_STALL_BOOT_MS = 10_000;

export function recordMainThreadStall(monitor: PerformanceMonitor, startedMs: number, durationMs: number, surface: PerformanceSurface = "desktop", context?: StallContext): void {
  if (!Number.isFinite(startedMs) || !Number.isFinite(durationMs) || durationMs < MAIN_THREAD_STALL_THRESHOLD_MS) return;
  const handle = monitor.begin("main_thread_stall", surface);
  if (!handle) return;
  monitor.mark(handle, startedMs < MAIN_THREAD_STALL_BOOT_MS ? "boot" : "active", durationMs);
  if (context) {
    monitor.attributeStall?.(handle, context);
    monitor.mark(handle, "context", durationMs);
    if (durationMs >= 500) monitor.mark(handle, "observed", durationMs);
  }
  monitor.end(handle, "completed", durationMs);
}

/** Keep legacy counters/durations for exactly the observations that the
 * currently admitted local collector did not own. The fallback timer and
 * browser entry observer use this same routing decision. */
export function routeObservedStalls(
  entries: readonly { startTime: number; duration: number }[],
  record: (startedMs: number, durationMs: number) => boolean,
  legacy: (name: "long_task_count" | "long_task_duration_ms", value: number) => void,
): void {
  let count = 0;
  for (const entry of entries) {
    if (record(entry.startTime, entry.duration)) continue;
    count++;
    legacy("long_task_duration_ms", entry.duration);
  }
  if (count > 0) legacy("long_task_count", count);
}
