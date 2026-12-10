import { test } from "bun:test";
import assert from "node:assert/strict";
import { UI_MOTION } from "../ui/tokens/designTokens";
import { initialSkeletonTiming } from "./initialSkeletonTiming";

const { asyncSpinnerDelayMs: delay, asyncSpinnerMinMs: minimum } = UI_MOTION;

function fixture() {
  let time = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const changes: boolean[] = [];
  const timing = initialSkeletonTiming((visible) => changes.push(visible), (ms, run) => {
    const id = ++nextId;
    timers.set(id, { at: time + ms, run });
    return () => { timers.delete(id); };
  });
  function advance(ms: number) {
    const end = time + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      time = next[1].at;
      timers.delete(next[0]);
      next[1].run();
    }
    time = end;
  }
  return { timing, changes, advance, timers };
}

test("fast cold loads never reveal a skeleton", () => {
  const f = fixture();
  f.timing.update(true);
  f.advance(delay - 1);
  f.timing.update(false);
  f.advance(minimum + delay);
  assert.deepEqual(f.changes, []);
  assert.equal(f.timers.size, 0);
});

test("a visible cold skeleton is held for the full minimum from commit", () => {
  const f = fixture();
  f.timing.update(true);
  f.advance(delay - 1);
  assert.deepEqual(f.changes, []);
  f.advance(1);
  assert.deepEqual(f.changes, [true]);
  // A busy frame delays the commit. The minimum must not start early.
  f.advance(100);
  f.timing.committedVisible();
  f.advance(10);
  f.timing.update(false);
  f.advance(minimum - 11);
  assert.deepEqual(f.changes, [true]);
  f.advance(1);
  assert.deepEqual(f.changes, [true, false]);
});

test("slow loads stay visible until content is ready, without restarting the hold", () => {
  const f = fixture();
  f.timing.update(true);
  f.advance(delay);
  f.timing.committedVisible();
  f.advance(minimum);
  f.timing.update(true);
  assert.deepEqual(f.changes, [true]);
  f.timing.update(false);
  assert.deepEqual(f.changes, [true, false]);
  assert.equal(f.timers.size, 0);
});

test("disposing a reader cancels a pending reveal or hold", () => {
  for (const shown of [false, true]) {
    const f = fixture();
    f.timing.update(true);
    if (shown) {
      f.advance(delay);
      f.timing.committedVisible();
      f.timing.update(false);
    }
    f.timing.dispose();
    f.advance(delay + minimum);
    assert.deepEqual(f.changes, shown ? [true] : []);
    assert.equal(f.timers.size, 0);
  }
});

test("a reveal superseded before commit does not start a minimum hold", () => {
  const f = fixture();
  f.timing.update(true);
  f.advance(delay);
  f.timing.update(false);
  f.timing.committedVisible();
  f.advance(minimum);
  assert.deepEqual(f.changes, [true, false]);
  assert.equal(f.timers.size, 0);
});
