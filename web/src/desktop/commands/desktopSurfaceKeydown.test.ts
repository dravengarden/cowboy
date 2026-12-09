import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { estimateListPageSize } from "./desktopSurfaceKeydown";

test("[PERF-CI-08] paging samples nearby rows rather than measuring the entire sidebar", () => {
  let reads = 0;
  const rows = Array.from({ length: 524 }, (_, i) => ({
    getBoundingClientRect: () => {
      reads++;
      return { height: i % 2 ? 36 : 24 };
    },
  })) as unknown as HTMLElement[];
  assert.equal(estimateListPageSize(rows, 100, 280), 10);
  assert.equal(reads, 3);
  assert.equal(estimateListPageSize(rows, 523, 360), 10);
  assert.equal(reads, 4);
});
