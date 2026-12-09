import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { clearDeliveryOptionsCache, deliveryOptionsReadIsFresh, readDeliveryOptions } from "./deliveryPolicy";

test("[PERF-CI-13] concurrent unsignaled delivery reads share one request, then refresh", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return Response.json({ status: "running" });
  }) as typeof fetch;
  try {
    const a = readDeliveryOptions("s1");
    const b = readDeliveryOptions("s1");
    assertEquals(a === b, true);
    await Promise.all([a, b]);
    assertEquals(calls, 1);
    assertEquals(deliveryOptionsReadIsFresh("s1"), true);
    assertEquals(deliveryOptionsReadIsFresh("s1", Date.now() + 2_000), false);
    assertEquals(deliveryOptionsReadIsFresh("s2"), false);
    await readDeliveryOptions("s1");
    assertEquals(calls, 2);
    await Promise.all([
      readDeliveryOptions("s1", new AbortController().signal),
      readDeliveryOptions("s1"),
    ]);
    assertEquals(calls, 4);
  } finally {
    globalThis.fetch = original;
    clearDeliveryOptionsCache();
  }
});
