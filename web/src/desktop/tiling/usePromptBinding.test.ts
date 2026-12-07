import { test } from "bun:test";
import assert from "node:assert/strict";
import { createPromptTargetStore, setWritableTargets, swapPromptTarget, writePromptDraft } from "../stage/promptTargetStore";
import { createPromptStageSnapshot } from "./usePromptBinding";

test("stage snapshot identity ignores draft writes but observes binding changes", () => {
  const store = createPromptTargetStore();
  const a = { sessionId: "a", paneId: 1 } as const;
  const b = { sessionId: "b", paneId: 2 } as const;
  store.update(state => swapPromptTarget(setWritableTargets(state, [a,b]), a).state);
  const snapshot = createPromptStageSnapshot(store);
  const before = snapshot();
  store.update(state => writePromptDraft(state, { sessionId: "a", bindingRevision: state.bindingRevision }, 0, {
    text: "hello", attachments: [], caret: { anchor: 5, head: 5 }, composing: true,
  }));
  assert.equal(snapshot(), before);
  assert.equal(store.get().drafts.get("a")?.text, "hello");
  store.update(state => swapPromptTarget(state, b).state);
  assert.equal(snapshot(), before); // composing blocks a switch
  store.update(state => writePromptDraft(state, { sessionId: "a", bindingRevision: state.bindingRevision }, 1, {
    text: "hello", attachments: [], caret: { anchor: 5, head: 5 }, composing: false,
  }));
  store.update(state => swapPromptTarget(state, b).state);
  assert.notEqual(snapshot(), before);
  assert.equal(snapshot().target?.sessionId, "b");
});

test("composition end schedules a stage invalidation only for a pending switch", async () => {
  const source = await Bun.file(new URL("./usePromptBinding.ts", import.meta.url)).text();
  assert.match(source, /if \(!pending.current\) return;\s+timer = setTimeout\(\(\) => \{\s+if \(pending.current\) setCompositionEpoch/);
});
