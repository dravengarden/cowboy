import { test } from "bun:test";
import assert from "node:assert/strict";
import { deferSidebarOrder } from "./useDeferredSidebarOrder";

test("defer a permutation without invalidating existing row identities, release the latest order", () => {
  const before = ["a", "b", "c"];
  assert.equal(deferSidebarOrder(before, ["b", "a", "c"], true), before);
  const latest = ["c", "b", "a"];
  assert.equal(deferSidebarOrder(before, latest, true), before);
  assert.equal(deferSidebarOrder(before, latest, false), latest);
  const structural = ["x", "b", "a"];
  assert.equal(deferSidebarOrder(before, structural, true), structural);
});
