import { test } from "bun:test";
import assert from "node:assert/strict";
import { navigatorMoveTargets } from "./moveTargets";

test("folders and tab gaps share a single prefix-free label pool", () => {
  const folders = [null, ...Array.from({ length: 24 }, (_, i) => String(i))];
  const tabs = ["a", "b"].map((key) => ({ key, pinned: false, preview: false }));
  const targets = navigatorMoveTargets(folders, tabs, true);
  assert.equal(targets.folderTargets.length, 25);
  assert.equal(targets.tabTargets.length, 3);
  assert.deepEqual(
    targets.tabTargets.map((target) => target.before),
    ["a", "b", null],
  );
  assert.equal(new Set(targets.labels).size, 28);
  for (const label of targets.labels)
    assert.equal(
      targets.labels.some((other) => other !== label && other.startsWith(label)),
      false,
    );
  assert.equal(navigatorMoveTargets(folders, tabs, false).tabTargets.length, 0);
});
