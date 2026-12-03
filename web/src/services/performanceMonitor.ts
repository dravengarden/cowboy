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
  "session.switch": {
    metric: "cowboy.client.performance.session_switch.duration",
    label: "Session switch",
    milestones: { transcript_shell_committed: "shell", history_committed: "history" },
  },
  "transcript.scrollback": {
    metric: "cowboy.client.performance.transcript_scrollback.duration",
    label: "Transcript scrollback",
    milestones: { scrollback_page_applied: "page" },
    intervalsToEnd: { scrollback_page_applied: "mount_wait" },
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
  mark(handle: PerformanceHandle, milestone: PerformanceMilestone): void;
  attributeSource(handle: PerformanceHandle, source: PerformanceSource): void;
  end(handle: PerformanceHandle, outcome: PerformanceOutcome): void;
  reset(): void;
}

export interface PerformanceSample {
  readonly version: 1;
  readonly operation: PerformanceOperation;
  readonly surface: PerformanceSurface;
  readonly outcome: PerformanceOutcome;
  readonly durationMs: number;
  readonly source?: PerformanceSource;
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
  drain(limit?: number): { samples: PerformanceSample[]; dropped: number };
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

export function createPerformanceMonitor(now = () => performance.now()): BufferedPerformanceMonitor {
  const active = new Map<PerformanceHandle, {
    operation: PerformanceOperation;
    surface: PerformanceSurface;
    started: number;
    source?: PerformanceSource;
    milestones: Partial<Record<PerformanceMilestone, number>>;
  }>();
  const samples: PerformanceSample[] = [];
  const stats = Object.fromEntries(operations.map((operation) => [
    operation, { begun: 0, ended: 0, droppedActive: 0, droppedBuffer: 0, pending: 0 },
  ])) as Record<PerformanceOperation, PerformanceCoverage>;
  const queueSizes = new Map<PerformanceOperation, number>();
  let revision = 0;
  let dropped = 0;
  return {
    enabled: true,
    get pending() { return samples.length; },
    get revision() { return revision; },
    coverage(operation) { return { ...stats[operation] }; },
    begin(operation, surface) {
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
    mark(handle, milestone) {
      const entry = active.get(handle);
      if (!entry || !Object.hasOwn(performanceOperations[entry.operation].milestones, milestone)) return;
      entry.milestones[milestone] ??= now() - entry.started;
    },
    attributeSource(handle, source) {
      const entry = active.get(handle);
      // The first usable source wins. Refreshing a replica with live history
      // is a separate event and does not change the original switch latency.
      if (entry?.operation === "session.switch") entry.source ??= source;
    },
    end(handle, outcome) {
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
        durationMs: now() - entry.started,
        milestones: entry.milestones,
        ...(entry.source ? { source: entry.source } : {}),
      });
    },
    reset() {
      active.clear();
      samples.length = 0;
      queueSizes.clear();
      for (const counters of Object.values(stats)) counters.pending = 0;
      dropped = 0;
    },
    drain(limit = samples.length) {
      const batch = { samples: samples.splice(0, limit), dropped };
      for (const { operation } of batch.samples) {
        queueSizes.set(operation, (queueSizes.get(operation) ?? 1) - 1);
        stats[operation].pending--;
      }
      dropped = 0;
      return batch;
    },
  };
}
