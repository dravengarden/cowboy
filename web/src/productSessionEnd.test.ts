import { readStoreSource } from "./appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals, assertRejects, assertThrows } from "../../tools/test-assert.ts";
import {
  announceProductSessionEnd,
  PRODUCT_SESSION_END_EVENT,
  ProductSessionEndEvent,
  productSessionSignal,
} from "./productSessionEnd.ts";
import { createIdbPersistenceOwner } from "../../components/state-sync-idb/index.ts";
import { FakeIndexedDb, microtasks } from "./idbPersistence.fixture.ts";
import { createSyncShutdown } from "./syncShutdown.ts";

test("session-end event seals synchronously and waits for all registered cleanup before navigation", async () => {
  const target = new EventTarget();
  const slow = Promise.withResolvers<void>();
  const events: string[] = [];
  let received: ProductSessionEndEvent | undefined;
  target.addEventListener(PRODUCT_SESSION_END_EVENT, (event) => {
    assertEquals(productSessionSignal(target).aborted, true);
    if (!(event instanceof ProductSessionEndEvent)) {
      throw new Error("untyped end event");
    }
    received = event;
    events.push("seal");
    event.waitUntil(slow.promise);
  });
  const navigation = announceProductSessionEnd(target).then((outcome) => {
    events.push("navigate");
    return outcome;
  });
  assertEquals(events, ["seal"]);
  await microtasks();
  assertEquals(events, ["seal"]);
  assertThrows(
    () => received!.waitUntil(Promise.resolve()),
    Error,
    "admission is closed",
  );
  slow.resolve();
  assertEquals(await navigation, "drained");
  assertEquals(events, ["seal", "navigate"]);
});

test("session-end observes cleanup rejection without trapping logout or calling it drained", async () => {
  const target = new EventTarget();
  target.addEventListener(PRODUCT_SESSION_END_EVENT, (event) => {
    if (event instanceof ProductSessionEndEvent) {
      event.waitUntil(Promise.reject(new Error("cleanup failed")));
    }
  });
  assertEquals(await announceProductSessionEnd(target), "failed");
  assertEquals(await announceProductSessionEnd(new EventTarget()), "drained");
});

test("session-end deadline does not turn a stuck IDB open into successful disposal", async () => {
  const factory = new FakeIndexedDb();
  factory.autoOpen = false;
  const database = createIdbPersistenceOwner({ factory });
  const listing = database.listKeys();
  const request = factory.requests[0]!;
  request.dispatchEvent(new Event("blocked"));
  await listing;
  const shutdown = createSyncShutdown(database);
  const target = new EventTarget();
  target.addEventListener(PRODUCT_SESSION_END_EVENT, (event) => {
    if (event instanceof ProductSessionEndEvent) event.waitUntil(shutdown([]));
  });
  assertEquals(await announceProductSessionEnd(target, 1), "pending");
  assertEquals(database.lifecycle.phase, "draining");
  assertEquals(database.lifecycle.openRequests, 1);
  request.succeed(request.result);
  await shutdown([]);
  assertEquals(database.lifecycle.phase, "disposed");
});

test("session-end deadlines are bounded before any observer can acquire effects", async () => {
  const target = new EventTarget();
  let called = 0;
  target.addEventListener(PRODUCT_SESSION_END_EVENT, () => called++);
  for (const timeout of [0, -1, 0.5, NaN, Infinity, 5001]) {
    await assertRejects(
      () => announceProductSessionEnd(target, timeout),
      RangeError,
    );
  }
  assertEquals(called, 0);
  assertEquals(productSessionSignal(target).aborted, false);
});

test("product authority lifetime is stable, ends before events and never revives for late consumers", async () => {
  const target = new EventTarget();
  const other = new EventTarget();
  const signal = productSessionSignal(target);
  const order: string[] = [];
  assertEquals(productSessionSignal(target), signal);
  signal.addEventListener("abort", () => order.push("fenced"));
  target.addEventListener(PRODUCT_SESSION_END_EVENT, () => order.push("event"));
  await announceProductSessionEnd(target);
  assertEquals(order, ["fenced", "event"]);
  assertEquals(productSessionSignal(target), signal);
  assertEquals(signal.aborted, true);
  assertEquals(productSessionSignal(other).aborted, false);
  await announceProductSessionEnd(target);
  assertEquals(order, ["fenced", "event", "event"]);
  const late = new EventTarget();
  await announceProductSessionEnd(late);
  assertEquals(productSessionSignal(late).aborted, true);
});

test("all controlled auth navigations await local end barriers without importing product store", async () => {
  const gate = await readFile(
    new URL("./auth/ProductAuthGate.tsx", import.meta.url), "utf8",
  );
  assertEquals(
    gate.match(/const ending = announceProductSessionEnd\(\);/g)?.length,
    3,
  );
  assertEquals(
    gate.match(
      /await Promise\.all\(\[deleteProductHistoryCache\(\), ending\]\);/g,
    )?.length,
    3,
  );
  // Each local writer is sealed before any asynchronous cache deletion can yield.
  assertEquals(
    gate.match(
      /const ending = announceProductSessionEnd\(\);\s+await Promise\.all\(\[deleteProductHistoryCache\(\), ending\]\);/g,
    )?.length,
    3,
  );
  assertEquals(gate.includes('from "../store"'), false);
  const store = await readStoreSource();
  assertEquals(
    store.includes(
      "productSessionAbandoned = true;\n  syncDatabase.stopAdmission();",
    ),
    true,
  );
  assertEquals(
    store.includes(
      "event instanceof ProductSessionEndEvent) event.waitUntil(closing)",
    ),
    true,
  );
});
