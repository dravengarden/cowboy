import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { configureInactivePayloadBudget, MIB, RecoverablePayloadCache } from "./payloadBudget";

test("inactive owners share one byte budget and preserve access order across caches", () => {
  const history = new RecoverablePayloadCache(20);
  const diff = new RecoverablePayloadCache(20);
  configureInactivePayloadBudget("desktop");
  try {
    history.set("recent", "history", 12 * MIB);
    diff.set("old", "diff", 10 * MIB);
    history.set("other", "other", 10 * MIB);
    assertEquals(history.get("recent"), "history");

    configureInactivePayloadBudget("mobile");
    assertEquals(diff.size, 0);
    assertEquals(history.size, 2);
    diff.set("new", "diff", 10 * MIB);
    assertEquals(history.get("other"), undefined);
    assertEquals(history.get("recent"), "history");
    assertEquals(diff.get("new"), "diff");
  } finally {
    history.clear();
    diff.clear();
    configureInactivePayloadBudget("mobile");
  }
});
