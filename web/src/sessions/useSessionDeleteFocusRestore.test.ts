import { test } from "bun:test";
import assert from "node:assert/strict";
import { pickSessionReplacementKey } from "./useSessionDeleteFocusRestore";

test("pickSessionReplacementKey keeps focus in the same visual slot by choosing the next surviving row", () => {
  const order = ["folder:a", "s1", "s2", "s3", "s4"];
  const remaining = new Set(["folder:a", "s1", "s3", "s4"]);
  assert.equal(pickSessionReplacementKey(order, "s2", remaining), "s3");
});

test("pickSessionReplacementKey falls back to the preceding row when the last item is removed", () => {
  const order = ["folder:a", "s1", "s2"];
  const remaining = new Set(["folder:a", "s1"]);
  assert.equal(pickSessionReplacementKey(order, "s2", remaining), "s1");
});

test("pickSessionReplacementKey skips multiple simultaneously removed rows", () => {
  const order = ["s1", "s2", "s3", "s4"];
  const remaining = new Set(["s1", "s4"]);
  assert.equal(pickSessionReplacementKey(order, "s2", remaining), "s4");
});

test("pickSessionReplacementKey returns null when no rows remain", () => {
  assert.equal(pickSessionReplacementKey(["s1"], "s1", new Set()), null);
});
