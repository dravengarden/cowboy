// Shared idle delivery owner, instantiated once per admitted collector.
// Each collector keeps its own coverage sequence, idle quota and transport.
import { OtlpTransport } from "./otelTransport";
import {
  PERFORMANCE_TRANSPORT_MAX_AGE_MS,
  PERFORMANCE_TURNS_PER_CHECK,
  periodicPerformanceCheck,
  schedulePerformanceIdle,
} from "./performanceIdle";
import { encodePerformanceBatch, type PerformanceIdentity } from "./performanceOtlp";
import type {
  BufferedPerformanceMonitor,
  PerformanceCoverage,
  PerformanceOperation,
} from "./services/performanceMonitor";
import { isStallActivityBusy } from "./stallContext";
import { newUuid } from "./uuid";

const EMPTY_COVERAGE: PerformanceCoverage = {
  begun: 0,
  ended: 0,
  droppedActive: 0,
  droppedBuffer: 0,
  pending: 0,
};

function sameCoverage(a: PerformanceCoverage, b: PerformanceCoverage): boolean {
  return (
    a.begun === b.begun &&
    a.ended === b.ended &&
    a.pending === b.pending &&
    a.droppedActive === b.droppedActive &&
    a.droppedBuffer === b.droppedBuffer
  );
}

interface Attempt {
  sequence: number;
  counts: PerformanceCoverage;
  at: number;
}

function operationDrainer(
  monitor: BufferedPerformanceMonitor,
  operations: readonly PerformanceOperation[],
  identity: PerformanceIdentity,
  transport: OtlpTransport,
) {
  const page = newUuid();
  const startedAt = Date.now();
  const attempted = new Map<PerformanceOperation, Attempt>();
  let cursor = 0;
  let cleanRevision = 0;
  let droppedSamples = 0;

  const next = (): PerformanceOperation | undefined => {
    // The empty, unchanged collector does not scan operations or arm idle work.
    if (monitor.pending === 0 && monitor.revision === cleanRevision) return undefined;
    for (let offset = 0; offset < operations.length; offset++) {
      const operation = operations[(cursor + offset) % operations.length]!;
      if (
        monitor.pendingFor(operation) > 0 ||
        !sameCoverage(
          monitor.coverage(operation),
          attempted.get(operation)?.counts ?? EMPTY_COVERAGE,
        )
      ) {
        return operation;
      }
    }
    cleanRevision = monitor.revision;
    return undefined;
  };

  const enqueue = (operation: PerformanceOperation, limit: number): void => {
    // A session switch can contribute four distinct points per sample
    // (end, shell, first screen, history). Eight such samples with large
    // cumulative counters can exceed 24 KiB even after coalescing. Seven
    // fit without serializing twice, splitting the operation or losing ends.
    const sampleLimit = operation === "session.switch" ? Math.min(limit, 7) : limit;
    const { samples, dropped } = monitor.drain(sampleLimit, operation);
    droppedSamples += dropped;
    cursor = (operations.indexOf(operation) + 1) % operations.length;
    const prior = attempted.get(operation);
    const current = monitor.coverage(operation);
    const at = Date.now();
    const sequence = (prior?.sequence ?? 0) + 1;
    const { bytes, points } = encodePerformanceBatch(
      operation,
      samples.filter((sample) => sample.surface === identity.surface),
      identity,
      {
        page,
        sequence,
        previous: prior?.counts ?? EMPTY_COVERAGE,
        current,
        fromMs: Math.min(prior?.at ?? startedAt, at),
        toMs: at,
      },
    );
    // Advance attempted evidence, not delivered evidence. A rejected/expired
    // transport batch leaves a real sequence gap or missing ends at intake.
    attempted.set(operation, { sequence, counts: current, at });
    transport.enqueue("metrics", bytes, points);
  };

  return {
    next,
    enqueue,
    get droppedSamples() {
      return droppedSamples;
    },
  };
}

interface DrainOptions extends Omit<PerformanceIdentity, "build"> {
  monitor: BufferedPerformanceMonitor;
  operations: readonly PerformanceOperation[];
  transport?: OtlpTransport;
  scheduleCheck?: (check: () => void) => () => void;
  admitted?: () => boolean;
  interactionBusy: () => boolean;
  refused: (status: number) => boolean;
  onRefused?: () => void;
  onStop?: () => void;
}

function performanceTransport(
  refused: (status: number) => boolean,
  onRefused: () => void,
): OtlpTransport {
  return new OtlpTransport(
    async (url, init) => {
      const response = await globalThis.fetch(url, init);
      if (refused(response.status) && !init?.signal?.aborted) onRefused();
      return response;
    },
    Date.now,
    newUuid,
    PERFORMANCE_TRANSPORT_MAX_AGE_MS,
  );
}

export function startPerformanceDrain({
  monitor,
  operations,
  surface,
  platform,
  engine,
  transport: suppliedTransport,
  scheduleCheck = periodicPerformanceCheck,
  admitted = () => true,
  interactionBusy,
  refused,
  onRefused,
  onStop,
}: DrainOptions) {
  const transport =
    suppliedTransport ??
    performanceTransport(refused, () => {
      stop();
      onRefused?.();
    });
  const batches = operationDrainer(
    monitor,
    operations,
    {
      surface,
      platform,
      engine,
      build:
        document.querySelector<HTMLMetaElement>('meta[name="cowboy-web-build"]')?.content ??
        "unknown",
    },
    transport,
  );

  let stopped = false;
  let pageHidden = false;
  let turns = 0;
  let idle: (() => void) | undefined;
  let collecting = false;
  const canRecord = (): boolean =>
    !stopped && admitted() && !pageHidden && document.visibilityState === "visible";
  const canSend = (): boolean =>
    canRecord() &&
    navigator.onLine !== false &&
    !interactionBusy() &&
    (engine !== "webkit" || !isStallActivityBusy());

  const collect = async (limit: number): Promise<void> => {
    collecting = true;
    try {
      if (!canSend()) return;
      // There is only one queued/in-flight envelope per collector. Retry
      // (or expire) it before consuming any newer completed samples.
      if (transport.pendingItems === 0) {
        const operation = batches.next();
        if (!operation || !canSend()) return;
        batches.enqueue(operation, limit);
      }
      if (transport.pendingItems > 0 && canSend())
        await transport.flush({ canSend, keepalive: false, priority: "low" });
    } finally {
      collecting = false;
      // Backpressure waits for the next check or an eligible wake. Never
      // burn the remainder of this check polling a retry's backoff timer.
      if (transport.pendingItems === 0) schedule();
    }
  };

  const schedule = (): void => {
    if (
      turns === 0 ||
      idle !== undefined ||
      collecting ||
      !canSend() ||
      (transport.pendingItems === 0 && batches.next() === undefined)
    )
      return;
    // Reserve at arm time so cancel/rearm on visibility cannot mint turns.
    turns--;
    const cancel = schedulePerformanceIdle((limit) => {
      if (idle !== cancel) return;
      idle = undefined;
      if (limit > 0 && canSend()) void collect(limit).catch(() => {});
      else schedule();
    });
    idle = cancel;
  };

  const cancelIdle = (): void => {
    idle?.();
    idle = undefined;
  };
  const onPageHide = (): void => {
    pageHidden = true;
    cancelIdle();
  };
  const onPageShow = (): void => {
    pageHidden = false;
    schedule();
  };
  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") cancelIdle();
    else schedule();
  };
  const signOut = (): void => {
    monitor.seal();
    stop();
  };
  const cancelCheck = scheduleCheck(() => {
    // A still-outstanding callback may run during this new period.
    turns = PERFORMANCE_TURNS_PER_CHECK - (idle === undefined ? 0 : 1);
    schedule();
  });
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelCheck();
    cancelIdle();
    transport.stop();
    onStop?.();
    monitor.reset();
    globalThis.removeEventListener("cowboy:product-sign-out", signOut);
    globalThis.removeEventListener("pagehide", onPageHide);
    globalThis.removeEventListener("pageshow", onPageShow);
    globalThis.removeEventListener("offline", cancelIdle);
    globalThis.removeEventListener("online", schedule);
    document.removeEventListener("visibilitychange", onVisibility);
  };
  globalThis.addEventListener("cowboy:product-sign-out", signOut);
  globalThis.addEventListener("pagehide", onPageHide);
  globalThis.addEventListener("pageshow", onPageShow);
  globalThis.addEventListener("offline", cancelIdle);
  globalThis.addEventListener("online", schedule);
  document.addEventListener("visibilitychange", onVisibility);
  return {
    stop,
    canRecord,
    get droppedSamples() {
      return batches.droppedSamples;
    },
  };
}
