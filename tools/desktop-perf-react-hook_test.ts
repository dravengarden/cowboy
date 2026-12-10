import { test } from "bun:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { reactHookScript } from "./desktop-perf-react-hook";

test("Lab React hook counts committed work and changed dependencies, not reused fibers", () => {
  const vm: any = {};
  runInNewContext(reactHookScript, vm);
  const hook = vm.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const counts = vm.__reactCounts;
  const context = {};
  const fiber = (value: number, alternate?: any) => ({
    type: function Consumer() {},
    tag: 0,
    flags: 1,
    alternate,
    dependencies: { firstContext: { context, memoizedValue: value } },
  });
  const old = fiber(0);
  counts.start();
  hook.onCommitFiberRoot(1, { current: old });
  counts.reset();
  hook.onCommitFiberRoot(1, { current: old });
  const next = fiber(1, old);
  hook.onCommitFiberRoot(1, { current: next });
  const result = JSON.parse(JSON.stringify(counts.stop()));
  assert.equal(result.commits, 2);
  assert.deepEqual(result.renders, { Consumer: 1 });
  assert.deepEqual(result.contextConsumers, { Consumer: 1 });
});
