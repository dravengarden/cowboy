import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { captureFixture, okReceipt } from "../tests/fixtures/performanceDrainClock";
import {
  decodePerformanceRequest,
  deliveredEnds,
  summarizeDelivery,
} from "../tests/fixtures/performanceDrainWire";
import { OTLP_MAX_BODY } from "./otelTransport";
import { encodePerformanceBatch } from "./performanceOtlp";
import {
  type BufferedPerformanceMonitor,
  createPerformanceMonitor,
  recordMainThreadStall,
  type PerformanceOperation,
  type PerformanceOutcome,
  type PerformanceSource,
  performanceOperations,
} from "./services/performanceMonitor";
import type { StallContext } from "./stallContext";
import { setUiTelemetryBusy } from "./uiTelemetry";
import { uiResponseLabels } from "./uiResponseLabels";

const STALL = "main_thread_stall";
const UI = "ui.response";
const CHECK = 30_000;
const operations = Object.keys(performanceOperations).filter(
  (operation) => operation !== STALL,
) as PerformanceOperation[];
const complete = (n: number) => ({
  observed: n,
  delivered: n,
  droppedActive: 0,
  droppedBuffer: 0,
  pending: 0,
  missing: 0,
  gaps: 0,
});

function assertSequences(
  fixture: ReturnType<typeof captureFixture>,
  operation: PerformanceOperation,
) {
  const batches = fixture.delivered.filter((batch) => batch.operation === operation);
  assert(batches.length > 0);
  let previous = { begun: 0, pending: 0, droppedActive: 0, droppedBuffer: 0 };
  for (const [index, batch] of batches.entries()) {
    const snapshot = batch.snapshot;
    assert.equal(snapshot.sequence, index + 1);
    assert.equal(snapshot.begunBefore, previous.begun);
    assert.equal(snapshot.pendingBefore, previous.pending);
    assert.equal(snapshot.droppedActiveBefore, previous.droppedActive);
    assert.equal(snapshot.droppedBufferBefore, previous.droppedBuffer);
    assert.equal(batch.points[0]!.delivery.page, batches[0]!.points[0]!.delivery.page);
    previous = snapshot;
  }
}

test("both fallback collectors deliver all 317 observations in a sustained hour with exact OTLP coverage", async () => {
  const f = captureFixture(false, { productionCadence: true });
  try {
    for (let i = 0; i < 317; i++) {
      await f.clock.advance(Math.floor((i * 3_600_000) / 317));
      const timers = f.clock.registrations.length;
      const serializations = f.serializations;
      const requests = f.requests.length;
      f.offerStall();
      f.offer();
      assert.equal(f.clock.registrations.length, timers, "no hot-path timer");
      assert.equal(f.serializations, serializations, "no hot-path serialization");
      assert.equal(f.requests.length, requests, "no hot-path request");
    }
    await f.clock.advance(3_600_000 + CHECK + 10_000);
    assert.deepEqual(
      {
        stall: summarizeDelivery(f.delivered, STALL),
        interaction: summarizeDelivery(f.delivered, UI),
      },
      { stall: complete(317), interaction: complete(317) },
    );
    assertSequences(f, STALL);
    assertSequences(f, UI);
    assert.equal(f.stallMonitor.pending, 0);
    assert.equal(f.interactionMonitor.pending, 0);
    assert.deepEqual(
      f.clock.registrations.filter((r) => r.kind === "check").map((r) => r.delay),
      [CHECK, CHECK],
    );
    assert.equal(f.serializations, f.requests.length);
    assert.equal(f.requests.length, f.clock.idleCallbacks.length);
    const before = f.clock.reservedTurns;
    await f.clock.advance(f.clock.now + 5 * CHECK);
    assert.equal(
      f.clock.reservedTurns,
      before,
      "unchanged empty collectors must not arm idle work",
    );
  } finally {
    await f.close();
  }
});

for (const nativeIdle of [false, true]) {
  test(`two ${nativeIdle ? "native" : "fallback"} collectors obey per-collector and page-wide slice/check quotas`, async () => {
    const f = captureFixture(nativeIdle);
    try {
      const limit = nativeIdle ? 8 : 4;
      const fill = (count: number) => {
        for (let i = 0; i < count; i++) {
          f.offerStall();
          f.offer();
        }
      };
      fill(32);
      assert.equal(f.serializations, 0);
      assert.equal(f.clock.reservedTurns, 0);
      for (let window = 1; window <= 2; window++) {
        await f.clock.advance(window * CHECK + 10_000);
        assert.equal(f.clock.reservedTurns, window * 8);
        assert.equal(f.clock.idleCallbacks.length, window * 8);
        assert.equal(f.serializations, window * 8);
        assert.equal(f.requests.length, window * 8);
        for (const operation of [STALL, UI] as const) {
          const batches = f.delivered.filter((batch) => batch.operation === operation);
          assert.equal(batches.length, window * 4);
          assert(batches.every((batch) => deliveredEnds(batch) === limit));
          assertSequences(f, operation);
        }
        if (window === 1) fill(limit * 4);
      }
      assert.equal(
        f.delivered.reduce((sum, batch) => sum + deliveredEnds(batch), 0),
        2 * 8 * limit,
      );
      assert.equal(f.clock.maxPendingIdle, 2);
      assert(f.maxInFlight <= 2);
    } finally {
      await f.close();
    }
  });

  test(`a missed ${nativeIdle ? "short native deadline" : "late quiet timer"} spends a turn but retries within the same check`, async () => {
    const f = captureFixture(nativeIdle);
    try {
      f.offerStall();
      f.offer();
      if (nativeIdle) f.clock.idleBudget = 7;
      else f.clock.idleLateness = 11;
      await f.clock.advance(CHECK + (nativeIdle ? 1 : 1011));
      assert.equal(f.clock.idleCallbacks.length, 2);
      assert.equal(f.serializations, 0);
      // The next native deadline/timer is already armed. For fallback a late
      // second turn is fine; later on-time turns must still fit this check.
      f.clock.idleBudget = 8;
      f.clock.idleLateness = 0;
      await f.clock.advance(CHECK + 10_000);
      assert.deepEqual(summarizeDelivery(f.delivered, STALL), complete(1));
      assert.deepEqual(summarizeDelivery(f.delivered, UI), complete(1));
      assert(f.clock.reservedTurns <= 8);

      f.offerStall();
      f.offer();
      if (nativeIdle) f.clock.idleBudget = 7;
      else f.clock.idleLateness = 11;
      const before = f.clock.reservedTurns;
      await f.clock.advance(2 * CHECK + 10_000);
      assert.equal(f.clock.reservedTurns - before, 8);
      assert.equal(f.serializations, 2);
      await f.clock.advance(3 * CHECK - 1);
      assert.equal(f.clock.reservedTurns - before, 8);
      f.clock.idleBudget = 8;
      f.clock.idleLateness = 0;
      await f.clock.advance(3 * CHECK + 10_000);
      assert.deepEqual(summarizeDelivery(f.delivered, STALL), complete(2));
      assert.deepEqual(summarizeDelivery(f.delivered, UI), complete(2));
    } finally {
      await f.close();
    }
  });
}

test("a dirty interaction operation with no completed sample gets a fair coverage turn amid buffered operations", async () => {
  const f = captureFixture();
  try {
    // Deliberately put the other operations behind a full first operation.
    for (let i = 0; i < 32; i++) f.offer("session.switch");
    for (const operation of operations) {
      if (operation === "session.switch") continue;
      if (operation === "transcript.stream") {
        assert(f.interactionMonitor.begin(operation, "desktop"));
      } else f.offer(operation);
    }
    for (let i = 0; i < 16; i++) f.offerStall();
    await f.clock.advance(2 * CHECK + 10_000);
    for (const operation of operations) {
      assert(
        f.delivered.some(
          (batch) =>
            batch.operation === operation &&
            (operation === "transcript.stream" || deliveredEnds(batch) > 0),
        ),
        `starved ${operation}`,
      );
    }
    const stream = f.delivered.find((batch) => batch.operation === "transcript.stream")!;
    assert.equal(stream.points.length, 1);
    assert.equal(stream.points[0]!.attrs.milestone, "coverage");
    assert.equal(stream.points[0]!.count, 0);
    assert.equal(stream.snapshot.begun, 1);
    assert.equal(stream.snapshot.pending, 1);
    assert(summarizeDelivery(f.delivered, "session.switch")!.pending > 0);
    assert.deepEqual(summarizeDelivery(f.delivered, STALL), complete(16));
    assert.equal(f.serializations, f.requests.length);
    // Let the other samples finish and ensure unchanged counters, including
    // that still-active stream, do not produce endless coverage batches.
    await f.clock.advance(10 * CHECK);
    const count = f.requests.length;
    await f.clock.advance(12 * CHECK);
    assert.equal(f.requests.length, count);
    assert.equal(f.interactionMonitor.pending, 0);
    assert.equal(f.interactionMonitor.coverage("transcript.stream").pending, 1);
    for (const operation of operations) assertSequences(f, operation);
  } finally {
    await f.close();
  }
});

test("WebKit recent activity is rechecked even for an already-armed native deadline", async () => {
  const f = captureFixture(true);
  try {
    f.offerStall();
    f.offer();
    await f.clock.advance(CHECK);
    assert.equal(f.clock.pendingIdle, 2);
    f.setStallBusy(true);
    await f.clock.advance(CHECK + 10);
    assert.equal(f.serializations, 0);
    assert.equal(f.requests.length, 0);
    f.setStallBusy(false);
    // Reconnect may use remaining turns but may not grant new ones.
    f.setOnline(true);
    await f.clock.advance(CHECK + 20);
    assert.deepEqual(summarizeDelivery(f.delivered, STALL), complete(1));
    assert.deepEqual(summarizeDelivery(f.delivered, UI), complete(1));
    assert.equal(f.clock.reservedTurns, 4);
  } finally {
    await f.close();
  }
});

for (const owner of ["stall", "interaction"] as const) {
  test(`${owner} rechecks the WebKit activity gate after serialization and before upload`, async () => {
    const f = captureFixture(true, { owners: owner });
    try {
      const operation = owner === "stall" ? STALL : UI;
      const offer = owner === "stall" ? () => f.offerStall() : () => f.offer();
      // Model an activity transition at the serialization/transport boundary.
      // The new immutable batch must wait, not be replaced by newer samples.
      f.afterSerialize(() => f.setStallBusy(true));
      offer();
      await f.clock.advance(CHECK + 10);
      assert.equal(f.serializations, 1);
      assert.equal(f.requests.length, 0);
      offer();
      f.afterSerialize(() => {});
      f.setStallBusy(false);
      f.setOnline(true);
      await f.clock.advance(CHECK + 20);
      assert.deepEqual(summarizeDelivery(f.delivered, operation), complete(2));
      assert.equal(f.serializations, 2);
      assert.equal(f.requests.length, 2);
      assert.equal(f.requests[0]!.batch.snapshot.begun, 1);
      assert.equal(f.requests[1]!.batch.snapshot.begunBefore, 1);
    } finally {
      await f.close();
    }
  });
}

test("an outstanding native callback across a periodic check still counts toward the new window", async () => {
  const f = captureFixture(true);
  try {
    for (let i = 0; i < 32; i++) {
      f.offerStall();
      f.offer();
    }
    f.clock.idleLateness = CHECK + 1;
    await f.clock.advance(CHECK);
    assert.equal(f.clock.pendingIdle, 2);
    f.clock.idleLateness = 0;
    await f.clock.advance(2 * CHECK + 10_000);
    assert.equal(f.clock.idleCallbacks.length, 8);
    assert.equal(f.clock.reservedTurns, 8);
    assert.equal(f.clock.maxPendingIdle, 2);
    assert.deepEqual(summarizeDelivery(f.delivered, STALL), complete(32));
    assert.deepEqual(summarizeDelivery(f.delivered, UI), complete(32));
  } finally {
    await f.close();
  }
});

test("a stall recorded while admitted is not serialized or uploaded after admission changes", async () => {
  const f = captureFixture(true, { owners: "stall" });
  try {
    f.offerStall();
    await f.clock.advance(CHECK);
    assert.equal(f.clock.pendingIdle, 1);
    f.setAdmitted(false);
    await f.clock.advance(CHECK + 10);
    assert.equal(f.serializations, 0);
    assert.equal(f.requests.length, 0);
    assert.equal(f.stallMonitor.pending, 1);
    f.offerStall();
    assert.equal(f.stallMonitor.pending, 1);
    f.setAdmitted(true);
    await f.clock.advance(2 * CHECK + 10);
    assert.deepEqual(summarizeDelivery(f.delivered, STALL), complete(1));
  } finally {
    await f.close();
  }
});

test("busy/hidden/offline saturation retains 32/32 caps and reports exact losses instead of forced work", async () => {
  const f = captureFixture();
  try {
    f.setOnline(false);
    f.setStallBusy(true);
    setUiTelemetryBusy("ime", true);
    setUiTelemetryBusy("scroll", true);
    for (let i = 0; i < 40; i++) {
      f.offerStall();
      f.offer();
    }
    const active = Array.from({ length: 32 }, () =>
      f.interactionMonitor.begin("session.switch", "desktop"),
    );
    assert(active.every(Boolean));
    for (let i = 0; i < 8; i++)
      assert.equal(f.interactionMonitor.begin("session.switch", "desktop"), null);
    for (const handle of active) f.interactionMonitor.end(handle!, "completed", 30);
    await f.clock.advance(3 * CHECK);
    f.setVisible(false);
    f.offerStall(); // Hidden stalls are not observations.
    f.setOnline(true);
    setUiTelemetryBusy("ime", false);
    await f.clock.advance(4 * CHECK);
    f.setVisible(true);
    await f.clock.advance(5 * CHECK);
    f.setStallBusy(false);
    await f.clock.advance(6 * CHECK);
    assert.equal(f.requests.length, 0);
    assert.equal(f.clock.reservedTurns, 0);
    assert.equal(f.serializations, 0);
    assert.equal(f.stallMonitor.pending, 32);
    assert.equal(f.interactionMonitor.pending, 64);
    setUiTelemetryBusy("scroll", false);
    // A first bounded slice reports both already-dropped and still-pending ends.
    await f.clock.advance(7 * CHECK + 10_000);
    const partial = summarizeDelivery(f.delivered, STALL)!;
    assert.equal(partial.observed, 40);
    assert.equal(partial.delivered, 16);
    assert.equal(partial.pending, 16);
    assert.equal(partial.droppedBuffer, partial.observed - partial.delivered - partial.pending);
    await f.clock.advance(12 * CHECK);
    assert.deepEqual(summarizeDelivery(f.delivered, STALL), {
      ...complete(40),
      delivered: 32,
      droppedBuffer: 8,
    });
    assert.deepEqual(summarizeDelivery(f.delivered, UI), {
      ...complete(40),
      delivered: 32,
      droppedBuffer: 8,
    });
    assert.deepEqual(summarizeDelivery(f.delivered, "session.switch"), {
      ...complete(40),
      delivered: 32,
      droppedActive: 8,
    });
  } finally {
    await f.close();
  }
});

test("hidden/offline/pagehide cancellation and repeated wake do not replenish either collector's quota", async () => {
  const f = captureFixture();
  try {
    f.offerStall();
    f.offer();
    await f.clock.advance(CHECK);
    assert.equal(f.clock.pendingIdle, 2);
    for (let i = 0; i < 5; i++) {
      f.setVisible(false);
      assert.equal(f.clock.pendingIdle, 0);
      f.pageEvent("pagehide");
      f.setOnline(false);
      f.setVisible(true);
      f.setOnline(true);
      assert.equal(f.clock.pendingIdle, 0);
      f.pageEvent("pageshow");
    }
    assert.equal(f.clock.reservedTurns, 8);
    assert.equal(f.clock.pendingIdle, 0);
    await f.clock.advance(2 * CHECK - 1);
    assert.equal(f.requests.length, 0);
    await f.clock.advance(2 * CHECK + 10_000);
    assert.deepEqual(summarizeDelivery(f.delivered, STALL), complete(1));
    assert.deepEqual(summarizeDelivery(f.delivered, UI), complete(1));
  } finally {
    await f.close();
  }
});

test("both collectors retry identical immutable bytes before draining newer samples and do not spin on backpressure", async () => {
  const f = captureFixture();
  try {
    const pendingAtRetry: number[] = [];
    f.reply((request) => {
      const same = f.requests.filter((r) => r.batch.operation === request.batch.operation);
      if (same.length === 1) return new Response(null, { status: 503 });
      if (same.length === 2) {
        pendingAtRetry.push(
          request.batch.operation === STALL ? f.stallMonitor.pending : f.interactionMonitor.pending,
        );
      }
      return okReceipt();
    });
    f.offerStall();
    f.offer();
    await f.clock.advance(CHECK + 2_000);
    f.offerStall();
    f.offer();
    await f.clock.advance(2 * CHECK - 1);
    assert.equal(f.serializations, 2);
    assert.equal(f.requests.length, 2);
    assert.equal(f.clock.reservedTurns, 2, "no immediate retry loop");
    await f.clock.advance(2 * CHECK + 10_000);
    assert.deepEqual(pendingAtRetry, [1, 1]);
    for (const operation of [STALL, UI] as const) {
      const [first, retry, next] = f.requests.filter((r) => r.batch.operation === operation);
      assert(first && retry && next);
      assert.equal(retry.url, first.url);
      assert.deepEqual(retry.body, first.body);
      assert.notEqual(next.url, first.url);
      assert.equal(next.batch.snapshot.sequence, 2);
      assert.deepEqual(summarizeDelivery(f.delivered, operation), complete(2));
      assertSequences(f, operation);
    }
    assert.equal(f.serializations, 4);
    assert.equal(f.requests.length, 6);
  } finally {
    await f.close();
  }
});

test("the default transport of both collectors retains a queued envelope for just under fifteen minutes", async () => {
  const f = captureFixture();
  try {
    f.reply((request) =>
      f.requests.filter((r) => r.batch.operation === request.batch.operation).length === 1
        ? new Response(null, { status: 503 })
        : okReceipt(),
    );
    f.offerStall();
    f.offer();
    await f.clock.advance(CHECK + 2_000);
    f.setOnline(false);
    const born = f.requests[0]!.at;
    await f.clock.advance(born + 15 * 60_000 - 5_000);
    assert.equal(f.requests.length, 2);
    f.setOnline(true);
    await f.clock.advance(born + 15 * 60_000 - 1_000);
    for (const operation of [STALL, UI] as const) {
      const [first, retry] = f.requests.filter((r) => r.batch.operation === operation);
      assert(first && retry);
      assert.equal(retry.url, first.url);
      assert.deepEqual(retry.body, first.body);
      assert.deepEqual(summarizeDelivery(f.delivered, operation), complete(1));
    }
    assert.equal(f.serializations, 2);
  } finally {
    await f.close();
  }
});

for (const expiration of ["age", "attempts"] as const) {
  test(`expired ${expiration} envelopes become missing wire evidence, not delivered ends`, async () => {
    const f = captureFixture();
    try {
      f.reply((request) =>
        request.batch.snapshot.sequence === 2 ? new Response(null, { status: 503 }) : okReceipt(),
      );
      f.offerStall();
      f.offer();
      await f.clock.advance(CHECK + 2_000);
      f.offerStall();
      f.offer();
      await f.clock.advance(2 * CHECK + 2_000);
      f.offerStall();
      f.offer();
      if (expiration === "age") {
        f.setOnline(false);
        await f.clock.advance(f.requests.at(-1)!.at + 15 * 60_000);
        f.setOnline(true);
        await f.clock.advance(f.clock.now + CHECK + 10_000);
      } else await f.clock.advance(8 * CHECK + 10_000);
      for (const operation of [STALL, UI] as const) {
        const tried = f.requests.filter(
          (r) => r.batch.operation === operation && r.batch.snapshot.sequence === 2,
        );
        assert.equal(tried.length, expiration === "age" ? 1 : 5);
        assert(
          tried.every((r) => r.url === tried[0]!.url && Buffer.from(r.body).equals(tried[0]!.body)),
        );
        assert.deepEqual(summarizeDelivery(f.delivered, operation), {
          ...complete(3),
          delivered: 2,
          missing: 1,
          gaps: 1,
        });
      }
      assert.equal(f.serializations, 6);
    } finally {
      await f.close();
    }
  });
}

test("an unexpected local serialization failure defers the collector and leaves missing ends honest", async () => {
  const f = captureFixture();
  try {
    f.afterSerialize(() => {
      throw new Error("fixture serialization failure");
    });
    f.offerStall();
    f.offer();
    await f.clock.advance(CHECK + 10_000);
    assert.equal(f.serializations, 2);
    assert.equal(f.requests.length, 0);
    assert.equal(f.clock.reservedTurns, 2);
    f.afterSerialize(() => {});
    f.offerStall();
    f.offer();
    await f.clock.advance(2 * CHECK + 10_000);
    for (const operation of [STALL, UI] as const)
      assert.deepEqual(summarizeDelivery(f.delivered, operation), {
        ...complete(2),
        delivered: 1,
        missing: 1,
      });
    assert.equal(f.serializations, 4);
    assert.equal(f.requests.length, 2);
  } finally {
    await f.close();
  }
});

test("each owner holds only one ongoing flush, rechecks admission and seals on sign-out", async () => {
  const f = captureFixture();
  try {
    f.setAdmitted(false);
    f.offerStall();
    assert.equal(f.stallMonitor.pending, 0);
    f.setAdmitted(true);
    f.reply(
      (request) =>
        new Promise<Response>((resolve) => {
          request.signal.addEventListener("abort", () => resolve(okReceipt()), { once: true });
        }),
    );
    f.offerStall();
    f.offer();
    f.setOnline(false);
    await f.clock.advance(2 * CHECK - 2_000);
    f.setOnline(true);
    await f.clock.advance(2 * CHECK - 1_000);
    assert.equal(f.inFlight, 2);
    f.offerStall();
    f.offer();
    await f.clock.advance(2 * CHECK + 10);
    assert.equal(f.serializations, 2);
    assert.equal(f.maxInFlight, 2);
    assert.equal(f.clock.pendingIdle, 0);
    f.pageEvent("cowboy:product-sign-out");
    await f.clock.settle();
    assert(f.requests.every((request) => request.signal.aborted));
    assert.equal(f.clock.pendingTimers, 0);
    f.offerStall();
    f.offer();
    f.setOnline(true);
    f.pageEvent("pageshow");
    await f.clock.advance(4 * CHECK);
    assert.equal(f.stallMonitor.pending, 0);
    assert.equal(f.interactionMonitor.pending, 0);
    assert.equal(f.serializations, 2);
    assert.equal(f.delivered.length, 0);
  } finally {
    await f.close();
  }
});

function distinctStallContext(i: number): StallContext {
  return {
    interaction: "session_switch",
    mounted: "unknown",
    ws_messages: i & 1 ? "5-19" : "1-4",
    react_commits: i & 2 ? "5-19" : "1-4",
    stream: "inactive",
    visibility: "visible",
    detector: i & 4 ? "frame_gap" : "heartbeat",
  };
}

function completeDistinctSample(
  monitor: BufferedPerformanceMonitor,
  operation: PerformanceOperation,
  i: number,
): void {
  const outcomes: PerformanceOutcome[] = [
    "completed",
    "superseded",
    "failed",
    "cancelled",
    "timeout",
  ];
  const sources: PerformanceSource[] = ["memory", "network", "replica", "unknown"];
  const handle = monitor.begin(operation, "desktop")!;
  for (const milestone of Object.keys(performanceOperations[operation].milestones))
    monitor.mark(handle, milestone as Parameters<typeof monitor.mark>[1], 50);
  monitor.attributeSource(handle, sources[i % sources.length]!);
  monitor.attributeUiResponse?.(handle, {
    kind: uiResponseLabels.kind[i % 3]!,
    trigger: uiResponseLabels.trigger[Math.floor(i / 3)]!,
  });
  monitor.end(handle, outcomes[i % outcomes.length]!, 1000);
}

test("worst-case native slices coalesce one bounded operation body each, including closed stall and UI labels", async () => {
  const f = captureFixture(true);
  try {
    for (let i = 0; i < 8; i++) {
      if (i === 4) await f.clock.advance(10_000); // include boot and active phase points
      f.offerStall(distinctStallContext(i));
      for (const operation of operations)
        completeDistinctSample(f.interactionMonitor, operation, i);
    }
    await f.clock.advance(2 * CHECK + 10_000);
    assert.equal(f.requests.length, operations.length + 2);
    assert.equal(f.serializations, f.requests.length);
    for (const operation of [...operations, STALL]) {
      assert.deepEqual(summarizeDelivery(f.delivered, operation), complete(8));
    }
    const stall = f.delivered.find((batch) => batch.operation === STALL)!;
    assert.equal(stall.points.filter((point) => point.attrs.milestone === "observed").length, 8);
    assert.equal(stall.points.filter((point) => point.attrs.milestone === "context").length, 8);
    assert.equal(stall.points.length, 19); // 8 context + 8 observed + boot/active/end
    const switches = f.delivered.filter((batch) => batch.operation === "session.switch");
    assert.deepEqual(
      switches.map((batch) => batch.points.length),
      [28, 4],
    );
    assert.deepEqual(switches.map(deliveredEnds), [7, 1]);
    assert.equal(f.delivered.find((batch) => batch.operation === UI)!.points.length, 24);
  } finally {
    await f.close();
  }
});

test("maximum-point slices still fit the OTLP body cap at large cumulative counters", () => {
  const monitor = createPerformanceMonitor(() => 20_000);
  for (let i = 0; i < 8; i++) {
    recordMainThreadStall(monitor, i < 4 ? 0 : 10_000, 550, "desktop", distinctStallContext(i));
    for (const operation of operations) completeDistinctSample(monitor, operation, i);
  }
  const { samples } = monitor.drain();
  // Keep the large counters within the Controller's closed admission limits.
  // This exercises the longest sequence/counter varints and build stamp in
  // addition to maximum point fanout, without a million synthetic events.
  const previous = {
    begun: 999_992,
    ended: 699_992,
    droppedActive: 300_000,
    droppedBuffer: 200_000,
    pending: 0,
  };
  const current = { ...previous, begun: 1_000_000, ended: 700_000 };
  for (const operation of [...operations, STALL]) {
    const { bytes, points } = encodePerformanceBatch(
      operation,
      samples
        .filter((s) => s.operation === operation)
        .slice(0, operation === "session.switch" ? 7 : 8),
      {
        engine: "webkit",
        surface: "desktop",
        platform: "macos",
        build: "cowboy-v1796976000000000",
      },
      {
        page: "b04e5a9b-27db-4b4b-b969-5fe9c33ca1f9",
        sequence: 1_000_000,
        previous,
        current,
        fromMs: 1796976000000,
        toMs: 1796976030000,
      },
    );
    assert(bytes && bytes.byteLength <= OTLP_MAX_BODY, `${operation}: ${bytes?.byteLength} bytes`);
    const batch = decodePerformanceRequest(bytes);
    assert.equal(batch.points.length, points);
    assert.equal(deliveredEnds(batch), operation === "session.switch" ? 7 : 8);
  }
});
