import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { createPresentationClock } from "./presentationClock";

test("one shared presentation interval follows the active subscriber lifetime", () => {
  let now = 100;
  let starts = 0;
  let stops = 0;
  const intervals = new Map<number, () => void>();
  const getStore = createPresentationClock({
    now: () => now,
    start: (tick, period) => {
      assert.equal(period, 1000);
      intervals.set(++starts, tick);
      return starts;
    },
    stop: (timer) => {
      assert.ok(intervals.delete(timer));
      stops++;
    },
  });
  const active = getStore(true);
  const inactive = getStore(false);
  const idleSnapshot = inactive.getSnapshot();
  let a = 0;
  let b = 0;
  let idle = 0;
  const offIdle = inactive.subscribe(() => idle++);
  assert.equal(intervals.size, 0);
  now = 200;
  const offA = active.subscribe(() => a++);
  assert.equal(active.getSnapshot(), 200);
  assert.equal(intervals.size, 1);
  const offB = active.subscribe(() => b++);
  assert.equal(starts, 1);
  now += 1000;
  intervals.forEach((tick) => tick());
  assert.deepEqual([a, b, idle], [1, 1, 0]);
  assert.equal(active.getSnapshot(), 1200);
  offA();
  assert.equal(stops, 0);
  now += 1000;
  intervals.forEach((tick) => tick());
  assert.deepEqual([a, b, idle], [1, 2, 0]);
  offB();
  assert.equal(intervals.size, 0);
  assert.equal(stops, 1);
  assert.equal(inactive.getSnapshot(), idleSnapshot);
  offIdle();
  now += 10000;
  const offAgain = active.subscribe(() => a++);
  assert.equal(active.getSnapshot(), now);
  assert.equal(starts, 2);
  offAgain();
  offAgain();
  assert.equal(stops, 2);
  assert.equal(intervals.size, 0);
});
