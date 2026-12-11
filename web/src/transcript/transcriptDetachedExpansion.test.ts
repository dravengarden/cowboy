import { test } from "bun:test";
import assert from "node:assert/strict";
import { createNativeScrollOwnershipRef } from "./transcriptDetachedExpansion";

test("native scroll ownership publishes only actual transitions", () => {
  const owner = createNativeScrollOwnershipRef();
  const values: boolean[] = [];
  const unsubscribe = owner.subscribe(() => values.push(owner.current));
  assert.equal(owner.current, false);
  for (let index = 0; index < 1_000; index++) owner.current = true;
  for (let index = 0; index < 1_000; index++) owner.current = false;
  assert.deepEqual(values, [true, false]);
  unsubscribe();
  owner.current = true;
  assert.deepEqual(values, [true, false]);
});
