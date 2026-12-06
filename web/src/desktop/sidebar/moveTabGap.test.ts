import { test } from "bun:test";
import assert from "node:assert/strict";
import { type DesktopTabs } from "../workspaceTabs";
import { moveToTabGap } from "./moveTabGap";

const state: DesktopTabs = {
  tabs: [
    { key: "p", pinned: true, preview: false },
    { key: "a", pinned: false, preview: false },
    { key: "b", pinned: false, preview: true },
  ],
  closed: [],
};

test("a sidebar item becomes a kept tab at the gap without replacing preview", () => {
  const next = moveToTabGap(state, "c", 2);
  assert.deepEqual(
    next.tabs.map((t) => t.key),
    ["p", "a", "c", "b"],
  );
  assert.equal(next.tabs.find((t) => t.key === "c")?.preview, false);
});

test("existing tab gap adjusts for removal and respects pinned partition", () => {
  assert.deepEqual(
    moveToTabGap(state, "a", 3).tabs.map((t) => t.key),
    ["p", "b", "a"],
  );
  assert.deepEqual(
    moveToTabGap(state, "b", 0).tabs.map((t) => t.key),
    ["p", "b", "a"],
  );
  assert.equal(moveToTabGap(state, "a", 4), state);
});
