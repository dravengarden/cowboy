import { test } from "bun:test";
import assert from "node:assert/strict";
import { createIncrementalRowObserver } from "./incrementalRowObserver";

test("prepend and recycle only change observations for changed nodes", () => {
  const a = {} as Element;
  const b = {} as Element;
  const c = {} as Element;
  const observed: Element[] = [];
  const removed: Element[] = [];
  let disconnected = 0;
  const rows = createIncrementalRowObserver({
    observe: (element: Element) => observed.push(element),
    unobserve: (element: Element) => removed.push(element),
    disconnect: () => disconnected++,
  } as ResizeObserver);
  rows.sync([a, b]);
  rows.sync([c, a, b]);
  assert.deepEqual(observed, [a, b, c]);
  rows.sync([c, b]);
  assert.deepEqual(removed, [a]);
  rows.disconnect();
  assert.equal(disconnected, 1);
  rows.sync([b]);
  assert.deepEqual(observed, [a, b, c, b]);
});
