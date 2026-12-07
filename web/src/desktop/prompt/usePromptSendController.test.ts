import { test } from "bun:test";
import assert from "node:assert/strict";
import type { Attachment } from "../../attachments";
import { attachmentsAfterSentPrefix } from "../../composer/useComposerDraftController";
import { getDraft, setDraft } from "../../draftStore";
import { createStageStore } from "../stage/deviceLocalStore";
import { promptDraft, promptEditorBinding, setWritableTargets, swapPromptTarget, writePromptDraft } from "../stage/promptTargetStore";
import { captureDesktopPrompt, settleMountedDesktopPrompt, singlePromptTarget, trackSentPrefix, waitForPromptComposition } from "./promptSendCapture";

import { desktopIdleDeliveryMenu } from "../../deliveryPickerCommands";
import { buildToolbarPresentation, type DesktopBufferActionsArgs } from "../useDesktopBufferActions";
import { v4ToolbarPresentation } from "./usePromptBufferActions";

test("Desktop Send offers the picker for ready new prompts, including idle, offline and busy", () => {
  const noop = () => {};
  const newPrompt = {
    sendable: true,
    canInsert: true,
    canJumpFront: false,
    canForce: false, // The old contextual-force hint cannot suppress the picker.
    canCurrentTurn: false,
    pending: false,
    progress: false,
    sendLabel: "Send" as const,
    sendDescription: "Send message",
    unavailableReason: "",
    onAttach: noop,
    onJumpFront: noop,
    onForce: noop,
    onCurrentTurn: noop,
    onSubmit: noop,
    getText: () => "unsent",
  };
  for (const status of ["running", "busy", "starting"] as const) {
    for (const serverConnected of [false, true]) {
      const args: DesktopBufferActionsArgs = {
        sessionId: "fixture",
        status,
        paused: false,
        serverConnected,
        queue: [],
        activeBuffer: { kind: "new" },
        resolvedRow: null,
        pendingRef: { current: null },
        sendButtonRef: { current: null },
        bufferMeta: { sendable: false, dirty: false, saving: false, scheduled: false },
        newPrompt,
        onCloseBuffer: noop,
        onOpenStop: noop,
        closingRef: { current: false },
      };
      const presentation = (delivering = false) =>
        v4ToolbarPresentation(buildToolbarPresentation(args, status === "busy"), args, delivering);
      assert.equal(presentation().primaryAction, "submit");
      assert.equal(presentation().canForce, true);
      assert.equal(presentation(true).canForce, false);
      args.newPrompt = { ...newPrompt, pending: true };
      assert.equal(presentation().canForce, false);
      args.newPrompt = { ...newPrompt, sendable: false };
      assert.equal(presentation().canForce, false);
    }
  }
});

test("the idle Desktop choice is independent of the provider's default Steer policy", () => {
  const idle = { desktop: true, busy: false, paused: false, queueCount: 0 };
  assert.equal(desktopIdleDeliveryMenu(idle), true);
  assert.equal(desktopIdleDeliveryMenu({ ...idle, busy: true }), false);
  assert.equal(desktopIdleDeliveryMenu({ ...idle, paused: true }), false);
  assert.equal(desktopIdleDeliveryMenu({ ...idle, queueCount: 1 }), false);
  assert.equal(desktopIdleDeliveryMenu({ ...idle, idleReady: false }), false);
  assert.equal(desktopIdleDeliveryMenu({ ...idle, desktop: false }), false);
});

test("only the sent prefix and separator newlines are consumed", () => {
  const prefix = trackSentPrefix("sent");
  prefix.observe("sent\n");
  prefix.observe("sent\n\nfollow-up\n![new](cowboy-att:new)");
  const next = "sent\n\nfollow-up\n![new](cowboy-att:new)";
  assert.equal(next.slice(prefix.removalLength(next)!), "follow-up\n![new](cowboy-att:new)");
});

test("editing inside the prefix permanently invalidates settlement even after undo", () => {
  const prefix = trackSentPrefix("sent");
  prefix.observe("sEnt");
  prefix.observe("sent");
  assert.equal(prefix.intact(), false);
  assert.equal(prefix.removalLength("sent\nfollow-up"), null);
});

test("composition defers settlement until the editor and native hold finish", async () => {
  let composing = true;
  const wait = waitForPromptComposition(() => composing, () => true);
  let ready = false;
  void wait.ready.then(() => { ready = true; });
  await Promise.resolve();
  assert.equal(ready, false);
  composing = false;
  assert.equal(await wait.ready, true);
});

test("unmount cancels deferred settlement", async () => {
  const wait = waitForPromptComposition(() => true, () => true);
  wait.cancel();
  assert.equal(await wait.ready, false);
});

test("remaining inline references, newly added files, and pending images survive prefix consumption", () => {
  const sent = { id: "sent" } as Attachment;
  const reused = { id: "reused" } as Attachment;
  const newFile = { id: "new-file" } as Attachment;
  const pending = { id: "pending", pending: true } as Attachment;
  assert.deepEqual(
    attachmentsAfterSentPrefix(
      "follow-up ![again](cowboy-att:reused) ![new](cowboy-att:pending)",
      [sent, reused, newFile, pending],
      [sent, reused],
    ),
    [reused, newFile, pending],
  );
});

test("durability settlement clears an unchanged draft after an equivalent attachment persistence", () => {
  const session = "settled-send";
  const attachment = { id: "settled", name: "file" } as Attachment;
  const attachments = [attachment];
  setDraft(session, { text: "sent", attachments });
  const revision = getDraft(session);
  const store = createStageStore(singlePromptTarget(session));
  const binding = promptEditorBinding(store.get())!;
  const read = () => ({ text: "sent", attachments, composing: false, caret: { anchor: 4, head: 4 } });
  const capture = captureDesktopPrompt(store, binding, read(), "send", "sent")!;
  setDraft(session, { text: "sent", attachments: [...attachments] });
  let updates = 0;
  const update = store.update;
  store.update = (reduce) => { updates++; return update(reduce); };
  assert.equal(settleMountedDesktopPrompt(
    store, binding, capture, trackSentPrefix(capture.text), attachments, read,
    () => getDraft(session) === revision,
    () => setDraft(session, { text: "", attachments: [] }),
    () => assert.fail("unexpected prefix removal"),
  ), true);
  assert.equal(updates, 1);
  assert.equal(getDraft(session).text, "");
  assert.equal(promptDraft(store.get(), session).text, "");
});

test("settlement consumes appended text and syncs the stage with pending attachments", () => {
  const session = "append-send";
  const sent = { id: "sent" } as Attachment;
  const pending = { id: "pending", pending: true } as Attachment;
  const store = createStageStore(singlePromptTarget(session));
  const binding = promptEditorBinding(store.get())!;
  let text = "sent";
  let attachments = [sent];
  const read = () => ({ text, attachments, composing: false, caret: { anchor: text.length, head: text.length } });
  const capture = captureDesktopPrompt(store, binding, read(), "send", "sent")!;
  const prefix = trackSentPrefix(text);
  text += "\n\nnew ![image](cowboy-att:pending)";
  attachments = [...attachments, pending];
  prefix.observe(text);
  assert.equal(settleMountedDesktopPrompt(
    store, binding, capture, prefix, [sent], read, () => false,
    () => assert.fail("unexpected clear"),
    (length) => {
      text = text.slice(length);
      attachments = attachmentsAfterSentPrefix(text, attachments, [sent]);
      return true;
    },
  ), true);
  assert.equal(text, "new ![image](cowboy-att:pending)");
  assert.deepEqual(promptDraft(store.get(), session).attachments, [pending]);
  assert.equal(promptDraft(store.get(), session).text, text);
});

test("a target swap or a reverted prefix edit refuses mounted settlement", () => {
  const session = "swap-send";
  const target = { sessionId: session, paneId: 1 as const };
  const other = { sessionId: "other", paneId: 2 as const };
  const store = createStageStore(setWritableTargets(singlePromptTarget(session), [target, other]));
  const binding = promptEditorBinding(store.get())!;
  const read = () => ({ text: "sent\nnew", attachments: [], composing: false, caret: { anchor: 8, head: 8 } });
  const capture = captureDesktopPrompt(store, binding, { ...read(), text: "sent" }, "send", "sent")!;
  const prefix = trackSentPrefix(capture.text);
  const settle = () => settleMountedDesktopPrompt(
    store, binding, capture, prefix, [], read, () => false,
    () => assert.fail("unexpected clear"), () => assert.fail("unexpected strip"),
  );
  prefix.observe("edited");
  prefix.observe("sent");
  assert.equal(settle(), false);
  store.update((state) => swapPromptTarget(swapPromptTarget(state, other).state, target).state);
  assert.equal(settleMountedDesktopPrompt(
    store, binding, capture, trackSentPrefix(capture.text), [], read, () => false,
    () => assert.fail("unexpected clear"), () => assert.fail("unexpected strip"),
  ), false);
});

test("the settled composition snapshot no longer blocks an otherwise unchanged send", async () => {
  const session = "ime-send";
  const store = createStageStore(singlePromptTarget(session));
  const binding = promptEditorBinding(store.get())!;
  let composing = false;
  const read = () => ({ text: "sent", attachments: [], composing, caret: { anchor: 4, head: 4 } });
  const capture = captureDesktopPrompt(store, binding, read(), "send", "sent")!;
  composing = true;
  store.update((state) => writePromptDraft(state, binding, capture.draftRevision, read()));
  const wait = waitForPromptComposition(() => composing, () => true);
  let cleared = false;
  const settlement = wait.ready.then((ready) => ready && settleMountedDesktopPrompt(
    store, binding, capture, trackSentPrefix(capture.text), [], read, () => true,
    () => { cleared = true; }, () => assert.fail("unexpected strip"),
  ));
  assert.equal(cleared, false);
  composing = false;
  assert.equal(await settlement, true);
  assert.equal(cleared, true);
  assert.equal(promptDraft(store.get(), session).text, "");
});
