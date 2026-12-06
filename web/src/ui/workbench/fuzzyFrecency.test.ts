import { test, expect } from "bun:test";
import { recordUse, frecencyScore } from "./fuzzyFrecency";
test("pure recording, half life and logarithmic frequency", () => {
  const first = recordUse({}, "a", 0);
  const second = recordUse(first, "a", 0);
  expect(first.a?.count).toBe(1);
  expect(frecencyScore(first, "a", 3 * 86400000)).toBe(0.5);
  expect(frecencyScore(second, "a", 0)).toBeCloseTo(Math.log2(3));
});
