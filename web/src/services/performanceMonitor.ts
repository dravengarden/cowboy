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
export type PerformanceHandle = object;

export interface PerformanceMonitor {
  readonly enabled: boolean;
  begin(operation: PerformanceOperation, surface: PerformanceSurface): PerformanceHandle | null;
  mark(handle: PerformanceHandle, milestone: PerformanceMilestone): void;
  end(handle: PerformanceHandle, outcome: PerformanceOutcome): void;
  reset(): void;
}

export interface PerformanceSample {
  readonly version: 1;
  readonly operation: PerformanceOperation;
  readonly surface: PerformanceSurface;
  readonly outcome: PerformanceOutcome;
  readonly durationMs: number;
  readonly milestones: Readonly<Partial<Record<PerformanceMilestone, number>>>;
}

export const noopPerformanceMonitor: PerformanceMonitor = {
  enabled: false,
  begin: () => null,
  mark() {},
  end() {},
  reset() {},
};

/** The pilot is deliberately memory-only. Read and drain it off the interaction path. */
export interface BufferedPerformanceMonitor extends PerformanceMonitor {
  readonly pending: number;
  drain(limit?: number): { samples: PerformanceSample[]; dropped: number };
}

export function createPerformanceMonitor(now = () => performance.now()): BufferedPerformanceMonitor {
  const active = new Map<PerformanceHandle, {
    operation: PerformanceOperation;
    surface: PerformanceSurface;
    started: number;
    milestones: Partial<Record<PerformanceMilestone, number>>;
  }>();
  const samples: PerformanceSample[] = [];
  let dropped = 0;
  return {
    enabled: true,
    get pending() { return samples.length; },
    begin(operation, surface) {
      if (active.size >= 32) {
        dropped++;
        return null;
      }
      const handle = {};
      active.set(handle, { operation, surface, started: now(), milestones: {} });
      return handle;
    },
    mark(handle, milestone) {
      const entry = active.get(handle);
      if (!entry || !Object.hasOwn(performanceOperations[entry.operation].milestones, milestone)) return;
      entry.milestones[milestone] ??= now() - entry.started;
    },
    end(handle, outcome) {
      const entry = active.get(handle);
      if (!entry) return;
      active.delete(handle);
      if (samples.length >= 128) {
        dropped++;
        return;
      }
      samples.push({
        version: 1,
        operation: entry.operation,
        surface: entry.surface,
        outcome,
        durationMs: now() - entry.started,
        milestones: entry.milestones,
      });
    },
    reset() {
      active.clear();
      samples.length = 0;
      dropped = 0;
    },
    drain(limit = samples.length) {
      const batch = { samples: samples.splice(0, limit), dropped };
      dropped = 0;
      return batch;
    },
  };
}
