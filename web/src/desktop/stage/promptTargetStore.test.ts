import { test } from "bun:test";
import { strict as assert } from "node:assert";
import type { Attachment } from "../../attachments";
import {
  boundPromptTarget,
  capturePromptSend,
  createPromptTargetStore,
  createPromptTargetState,
  finishCapturedSend,
  promptDraft,
  promptEditorBinding,
  resolveSiblingActionTarget,
  setWritableTargets,
  swapPromptTarget,
  togglePromptPin,
  writablePromptTarget,
  writePromptDraft,
  type PromptTargetState,
} from "./promptTargetStore";

const a = { sessionId: "a", paneId: 1 } as const;
const b = { sessionId: "b", paneId: 2 } as const;
const attachment: Attachment = {
  id: "file-a",
  name: "notes.txt",
  mimeType: "text/plain",
  isImage: false,
  block: { type: "text", text: "file A" },
};
function ready() {
  return swapPromptTarget(setWritableTargets(createPromptTargetState(), [a, b]), a).state;
}
function edit(
  state: PromptTargetState,
  text: string,
  attachments: Attachment[] = [],
  composing = false,
) {
  const binding = promptEditorBinding(state)!;
  return writePromptDraft(state, binding, promptDraft(state, binding.sessionId).draftRevision, {
    text,
    attachments,
    caret: { anchor: text.length, head: 0 },
    composing,
  });
}

test("follow last writable, lock pin, reject read-only focus and fail closed when the target disappears", () => {
  let state = ready();
  const readOnly = writablePromptTarget(
    3,
    { kind: "plan", itemId: "p", sessionId: "b" },
    () => true,
  );
  assert.equal(readOnly, null);
  assert.equal(
    writablePromptTarget(3, { kind: "session", sessionId: "readonly" }, () => false),
    null,
  );
  assert.equal(swapPromptTarget(state, readOnly).state, state);
  state = togglePromptPin(state);
  assert.equal(swapPromptTarget(state, b).status, "pinned");
  state = setWritableTargets(state, [b]);
  assert.equal(boundPromptTarget(state), null);
  assert.equal(capturePromptSend(state, promptEditorBinding(state)!, 0, "send", "id"), null);
  state = swapPromptTarget(state, b, { explicit: true }).state;
  assert.deepEqual(boundPromptTarget(state), b);
  assert.equal(state.pinned, true);
  state = togglePromptPin(setWritableTargets(state, [a, b]));
  assert.deepEqual(swapPromptTarget(state, a).state.target, a);
});

test("draft / attachment / caret swap is atomic and holds an active composition", () => {
  const store = createPromptTargetStore();
  store.update(() => edit(ready(), "first", [attachment], true));
  assert.equal(swapPromptTarget(store.get(), b).status, "composing");
  store.update((state) => edit(state, "first", [attachment]));
  const oldBinding = promptEditorBinding(store.get())!;
  const outgoing = {
    ...promptDraft(store.get(), "a"),
    text: "actual editor text",
    caret: { anchor: 4, head: 2 },
  };
  let commits = 0;
  store.subscribe(() => {
    commits += 1;
    const state = store.get();
    if (state.target?.sessionId === "b") {
      assert.equal(promptDraft(state, "a").text, "actual editor text");
      assert.deepEqual(promptDraft(state, "a").attachments, [attachment]);
      assert.equal(promptDraft(state, "b").text, "");
    }
  });
  store.update(
    (state) =>
      swapPromptTarget(state, b, { outgoing: { binding: oldBinding, draft: outgoing } }).state,
  );
  assert.equal(commits, 1);
  const restored = swapPromptTarget(store.get(), a);
  assert.deepEqual(restored.draft?.caret, { anchor: 4, head: 2 });
  assert.equal(restored.draft?.text, "actual editor text");
  assert.equal(
    writePromptDraft(restored.state, oldBinding, outgoing.draftRevision, outgoing),
    restored.state,
  );
});

test("pre-await capture survives focus/target/revision changes and clears only the accepted revision", async () => {
  let state = edit(ready(), "send only to a", [attachment]);
  const binding = promptEditorBinding(state)!;
  const rev = promptDraft(state, "a").draftRevision;
  const capture = capturePromptSend(state, binding, rev, "steer", "cmid-a")!;
  assert.equal(capture.sessionId, "a");
  assert.equal(capture.deliveryMode, "steer");
  assert.equal(capture.cmid, "cmid-a");
  const pending = (async () => {
    await Promise.resolve();
    assert.equal(capture.sessionId, "a");
    assert.equal(capture.text, "send only to a");
    assert.deepEqual(capture.attachments, [attachment]);
    state = finishCapturedSend(state, capture);
  })();
  state = edit(swapPromptTarget(state, b).state, "do not clear b");
  await pending;
  assert.equal(promptDraft(state, "a").text, "");
  assert.equal(promptDraft(state, "b").text, "do not clear b");
  state = edit(swapPromptTarget(state, a).state, "another message");
  assert.equal(finishCapturedSend(state, capture), state);
  assert.equal(capturePromptSend(state, binding, rev, "send", "stale"), null);
});

test("send capture blocks stale binding/revision, pending attachments, empty drafts and IME transactions", () => {
  let state = ready();
  const send = () =>
    capturePromptSend(
      state,
      promptEditorBinding(state)!,
      promptDraft(state, "a").draftRevision,
      "send",
      "c",
    );
  assert.equal(send(), null);
  state = edit(state, "composing", [], true);
  assert.equal(send(), null);
  state = edit(state, "encoding", [{ ...attachment, pending: true }]);
  assert.equal(send(), null);
  state = edit(state, "ready");
  assert.ok(send());
  assert.equal(capturePromptSend(state, promptEditorBinding(state)!, 0, "send", "c"), null);
  assert.equal(
    capturePromptSend(
      state,
      promptEditorBinding(state)!,
      promptDraft(state, "a").draftRevision,
      "send",
      "",
    ),
    null,
  );
});

test("sibling actions bind explicit identities; approvals cannot inherit the bound Prompt", () => {
  let state = ready();
  const binding = promptEditorBinding(state)!;
  const allowed = (id: string, _: string, key?: string) =>
    id === "a" || (id === "b" && key === "req-b");
  for (const action of [
    "queue",
    "schedule",
    "stop",
    "clear",
    "compact",
    "runConfig",
    "fork",
  ] as const) {
    assert.equal(
      resolveSiblingActionTarget(state, action, { kind: "prompt", binding }, allowed),
      "a",
    );
    assert.equal(
      resolveSiblingActionTarget(state, action, { kind: "session", sessionId: "" }, allowed),
      null,
    );
  }
  assert.equal(
    resolveSiblingActionTarget(state, "approval", { kind: "prompt", binding }, allowed),
    null,
  );
  assert.equal(
    resolveSiblingActionTarget(
      state,
      "approval",
      { kind: "approval", sessionId: "b", requestKey: "req-b" },
      allowed,
    ),
    "b",
  );
  state = swapPromptTarget(state, b).state;
  assert.equal(
    resolveSiblingActionTarget(state, "stop", { kind: "prompt", binding }, allowed),
    null,
  );
});

test("a caret-only snapshot while an accepted send is in flight does not strand its old draft", () => {
  let state = edit(ready(), "send A", [attachment]);
  const binding = promptEditorBinding(state)!;
  const original = promptDraft(state, "a");
  const capture = capturePromptSend(state, binding, original.draftRevision, "send", "c")!;
  state = swapPromptTarget(state, b, {
    outgoing: { binding, draft: { ...original, caret: { anchor: 1, head: 1 } } },
  }).state;
  assert.equal(promptDraft(state, "a").draftRevision, original.draftRevision);
  assert.equal(promptDraft(finishCapturedSend(state, capture), "a").text, "");
});

test("a pinned target follows the same session through a deterministic slot swap, never another session", () => {
  const state = togglePromptPin(ready());
  const moved = setWritableTargets(state, [
    { ...a, paneId: 2 },
    { ...b, paneId: 1 },
  ]);
  assert.deepEqual(boundPromptTarget(moved), { ...a, paneId: 2 });
  assert.equal(moved.pinned, true);
  assert.equal(boundPromptTarget(setWritableTargets(moved, [b])), null);
});

test("an optionally persisted device-local pin restores without draft content or write authority", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const store = createPromptTargetStore("workspace-a", storage);
  store.update(() => togglePromptPin(edit(ready(), "private draft", [attachment])));
  assert.ok(
    [...values.values()].every(
      (value) => !value.includes("private draft") && !value.includes("file A"),
    ),
  );
  const restored = createPromptTargetStore("workspace-a", storage).get();
  assert.equal(restored.pinned, true);
  assert.deepEqual(restored.target, a);
  assert.equal(boundPromptTarget(restored), null);
  assert.deepEqual(restored.drafts, new Map());
  assert.equal(createPromptTargetStore("workspace-b", storage).get().target, null);
});

test("draft-only changes do not rewrite persisted binding", () => {
  const writes: string[] = [];
  const store = createPromptTargetStore("workspace", {
    getItem: () => null,
    setItem: (_key, value) => writes.push(value),
  });
  store.update(() => ready());
  store.update((state) => edit(state, "one"));
  store.update((state) => edit(state, "two", [], true));
  assert.equal(writes.length, 1);
  store.update(togglePromptPin);
  assert.equal(writes.length, 2);
});

test("unchanged attachment references survive draft writes but captured sends clone them", () => {
  let state = edit(ready(), "one", [attachment]);
  const stored = promptDraft(state, "a");
  state = writePromptDraft(state, promptEditorBinding(state)!, stored.draftRevision, {
    ...stored,
    attachments: [...stored.attachments],
    composing: true,
  });
  const next = promptDraft(state, "a");
  assert.equal(next.attachments, stored.attachments);
  assert.equal(next.draftRevision, stored.draftRevision);
  state = writePromptDraft(state, promptEditorBinding(state)!, next.draftRevision, {
    ...next,
    composing: false,
  });
  const capture = capturePromptSend(state, promptEditorBinding(state)!, next.draftRevision, "send", "cmid")!;
  assert.notEqual(capture.attachments[0], next.attachments[0]);
  assert.deepEqual(capture.attachments, next.attachments);
});

test("composition snapshots reuse equal attachment copies without serialization or cloning", () => {
  const input: Attachment = { ...attachment, block: { type: "image", data: "x".repeat(2_000_000) } };
  let state = edit(ready(), "one", [input]);
  const saved = promptDraft(state, "a");
  const clone = globalThis.structuredClone;
  const stringify = JSON.stringify;
  try {
    globalThis.structuredClone = () => { throw new Error("unexpected clone"); };
    JSON.stringify = () => { throw new Error("unexpected serialization"); };
    for (const composing of [true, false, true, false]) {
      state = edit(state, "one", [input], composing);
      assert.equal(promptDraft(state, "a").attachments, saved.attachments);
      assert.equal(promptDraft(state, "a").draftRevision, saved.draftRevision);
    }
  } finally {
    globalThis.structuredClone = clone;
    JSON.stringify = stringify;
  }
  input.block.data = "changed";
  assert.notEqual(saved.attachments[0]?.block.data, input.block.data);
  state = edit(state, "one", [input]);
  assert.equal(promptDraft(state, "a").draftRevision, saved.draftRevision + 1);
  assert.equal(promptDraft(state, "a").attachments[0]?.block.data, "changed");
});
