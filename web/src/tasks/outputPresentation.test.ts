import { test } from "bun:test";
import assert from "node:assert/strict";
import { createOutputPublisher, outputAtTail } from "./outputPresentation";

test("output publishes at most twice per second while retaining every update", () => {
  let now = 0;
  let next = 0;
  const scheduled = new Map<number, { at: number; fire: () => void }>();
  const paints: [number, string][] = [];
  const publisher = createOutputPublisher("", text => paints.push([now, text]), 500, {
    start(fire, delay) {
      scheduled.set(++next, {at: now + delay, fire});
      return next;
    },
    cancel(timer) { scheduled.delete(timer); },
  });
  function advance(time: number) {
    now = time;
    for (const [key, timer] of scheduled) {
      if (timer.at <= time) {
        scheduled.delete(key);
        timer.fire();
      }
    }
  }
  publisher.update(value => value + "a");
  advance(499);
  publisher.update(value => value + "b");
  assert.deepEqual(paints, []);
  advance(500);
  assert.deepEqual(paints, [[500, "ab"]]);
  publisher.update(value => value + "c");
  advance(999);
  assert.equal(paints.length, 1);
  advance(1000);
  assert.deepEqual(paints, [[500, "ab"], [1000, "abc"]]);
  publisher.update(value => value + "d");
  publisher.close();
  advance(1500);
  assert.equal(paints.length, 2);
  assert.equal(scheduled.size, 0);
});

test("follow tail is held off on earlier lines and resumes at the lower edge", () => {
  assert.equal(outputAtTail(500, 0, 180), false);
  assert.equal(outputAtTail(500, 315, 180), false);
  assert.equal(outputAtTail(500, 316, 180), true);
  assert.equal(outputAtTail(500, 320, 180), true);
});
