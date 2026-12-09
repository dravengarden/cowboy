import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { visibleRegionItems } from "./desktopCommandHelpers";

test("[PERF-CI-07] sidebar navigation keeps DOM order without forcing row layout; other regions measure once", () => {
  let reads = 0;
  let offsets = 0;
  const rows = Array.from({ length: 524 }, (_, index) => ({
    get offsetParent() {
      offsets++;
      return {};
    },
    getBoundingClientRect() {
      reads++;
      return { top: 524 - index, left: index };
    },
    closest: () => (index === 2 ? {} : null),
    style: { display: index === 3 ? "none" : "" },
    parentElement: null,
  }));
  const region = {
    dataset: { desktopRegion: "sessions.list", desktopAxis: "vertical" },
    offsetParent: {},
    querySelector: () => null,
    querySelectorAll: () => rows,
  };
  const items = () => visibleRegionItems(region as unknown as HTMLElement);
  assert.deepEqual(
    items(),
    rows.filter((_, index) => index !== 2 && index !== 3),
  );
  assert.equal(reads, 0);
  assert.equal(offsets, 0);
  region.dataset.desktopRegion = "other";
  assert.deepEqual(items(), [...rows].reverse());
  assert.equal(reads, rows.length);
  region.dataset.desktopAxis = "horizontal";
  assert.deepEqual(items(), rows);
  assert.equal(reads, rows.length * 2);
});
