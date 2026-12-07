import { test } from "bun:test";
import assert from "node:assert/strict";

test("Agents context memo is independent of changing context wrappers", async () => {
  // The hook runs in the desktop provider tree; pin its memo contract without
  // replacing React's hook dispatcher or mocking shared modules in Bun.
  const source = await Bun.file(new URL("./useAgentsGroupController.ts", import.meta.url)).text();
  const memo = source.slice(source.indexOf("  return useMemo(() => {\n    const pick"));
  assert.ok(memo.includes("}, [all, rows, background, selected, parentId]);"));
  assert.doesNotMatch(memo, /\b(?:stage|attention)\??\./);
  assert.match(memo, /stageRef\.current/);
  assert.match(memo, /attentionRef\.current/);
});
