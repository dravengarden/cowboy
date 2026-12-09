import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { watchQuietMinutes } from "./TranscriptTailIndicators";

test("quiet minute ticks only run while working and publish changed minutes", () => {
  const changedAt = { current: Date.now() };
  const displayed = { current: 0 };
  const updates: number[] = [];
  const update = (minutes: number) => updates.push(minutes);
  const original = globalThis.setInterval;
  let tick: (() => void) | undefined;
  globalThis.setInterval = ((callback: () => void) => {
    tick = callback;
    return original(() => {}, 30_000);
  }) as typeof setInterval;
  let cleanup: (() => void) | undefined;
  try {
    assert.equal(watchQuietMinutes(false, false, changedAt, displayed, update), undefined);
    assert.equal(watchQuietMinutes(true, true, changedAt, displayed, update), undefined);
    assert.equal(tick, undefined);
    cleanup = watchQuietMinutes(true, false, changedAt, displayed, update);
    assert.ok(tick);
    (tick as () => void)();
    assert.deepEqual(updates, []);
    changedAt.current -= 60_000;
    (tick as () => void)();
    (tick as () => void)();
    assert.deepEqual(updates, [1]);
  } finally {
    cleanup?.();
    globalThis.setInterval = original;
  }
});
