import { test } from "bun:test";
import assert from "node:assert/strict";
import type { Attachment } from "../../attachments";
import { createStageStore } from "../stage/deviceLocalStore";
import {
  promptEditorBinding,
  promptDraft,
  setWritableTargets,
  swapPromptTarget,
  writePromptDraft,
} from "../stage/promptTargetStore";
import { captureDesktopPrompt, finishDesktopPrompt, singlePromptTarget } from "./promptSendCapture";

const a = { sessionId: "A", paneId: 1 as const };
const b = { sessionId: "B", paneId: 2 as const };
const file = { id: "one", name: "test.txt", mimeType: "text/plain", data: "bytes" } as Attachment;
const reading = (text: string, attachments: Attachment[] = [], composing = false) => ({
  text,
  attachments,
  composing,
  caret: { anchor: text.length, head: text.length },
});
const storeForTwo = () =>
  createStageStore(setWritableTargets(singlePromptTarget(a.sessionId), [a, b]));

test("live CM6 reading and cmid are captured before async admission; switching target cannot redirect them", () => {
  const store = storeForTwo();
  const files = [{ ...file }];
  const captured = captureDesktopPrompt(
    store,
    promptEditorBinding(store.get()),
    reading("hello A", files),
    "send",
    "cmid-A",
  )!;
  assert.equal(captured.sessionId, "A");
  assert.equal(captured.cmid, "cmid-A");
  files[0]!.name = "changed";
  store.update((state) => swapPromptTarget(state, b).state);
  const newer = captureDesktopPrompt(
    store,
    promptEditorBinding(store.get()),
    reading("hello B"),
    "steer",
    "cmid-B",
  )!;
  assert.equal(captured.attachments[0]!.name, "test.txt");
  assert.equal(newer.deliveryMode, "steer");
  let clears = 0;
  assert.equal(
    finishDesktopPrompt(
      store,
      captured,
      () => true,
      () => {
        clears += 1;
      },
    ),
    true,
  );
  assert.equal(promptDraft(store.get(), "A").text, "");
  assert.equal(promptDraft(store.get(), "B").text, "hello B");
  assert.equal(clears, 1);
});

test("stale mount and edits including same-text reverts cannot consume a new revision", () => {
  const store = storeForTwo();
  const binding = promptEditorBinding(store.get())!;
  const captured = captureDesktopPrompt(store, binding, reading("before"), "send", "old")!;
  store.update((state) => swapPromptTarget(swapPromptTarget(state, b).state, a).state);
  assert.equal(
    captureDesktopPrompt(store, binding, reading("stale callback"), "send", "stale"),
    null,
  );
  const updated = promptEditorBinding(store.get())!;
  const before = promptDraft(store.get(), "A");
  store.update((state) =>
    writePromptDraft(state, updated, before.draftRevision, reading("edited")),
  );
  store.update((state) =>
    writePromptDraft(state, updated, promptDraft(state, "A").draftRevision, reading("before")),
  );
  assert.equal(
    finishDesktopPrompt(
      store,
      captured,
      () => true,
      () => assert.fail("cleared newer edit"),
    ),
    false,
  );
  assert.equal(promptDraft(store.get(), "A").text, "before");
});

test("bound target unavailable, composing, pending attachments and repository revision mismatch fail closed", () => {
  const store = storeForTwo();
  const binding = promptEditorBinding(store.get())!;
  assert.equal(captureDesktopPrompt(store, binding, reading("IME", [], true), "send", "ime"), null);
  assert.equal(
    captureDesktopPrompt(
      store,
      binding,
      reading("", [{ ...file, pending: true }]),
      "send",
      "encoding",
    ),
    null,
  );
  const captured = captureDesktopPrompt(
    store,
    binding,
    reading("ready"),
    "send_and_pause",
    "ready",
  )!;
  assert.equal(
    finishDesktopPrompt(
      store,
      captured,
      () => false,
      () => assert.fail("cleared repository"),
    ),
    false,
  );
  store.update((state) => setWritableTargets(state, [b]));
  assert.equal(captureDesktopPrompt(store, binding, reading("unwritable"), "send", "no"), null);
});
