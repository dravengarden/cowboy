import { test } from "bun:test";
import assert from "node:assert/strict";
import { canReleaseScrollbackBoundary } from "./ScrollbackBoundary";

test("final 132px boundary stays reserved when a 52px page cannot replace its geometry", () => {
  // Before page: range 1000; after page, still with boundary: range 1052.
  assert.equal(canReleaseScrollbackBoundary(1652, 600, -1000, 132), false);
  assert.equal(canReleaseScrollbackBoundary(1652, 600, -920, 132), true);
  assert.equal(canReleaseScrollbackBoundary(1652, 600, 0, 132), true);
});
