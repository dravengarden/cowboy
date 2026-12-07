import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  canReturnFromPendingRow,
  COMMITTING_STALL_MS,
  CONNECTED_PENDING_STALL_MS,
  SENDING_STALL_MS,
  deliveryDeadlineDeferred,
  deliveryStallMs,
  destinationForPrompt,
  firstDeliveryAttempt,
  hasRecoveryDraftForSend,
  homeForOrigin,
  lateEchoRetiresRecoveryDraft,
  pendingSyncAppearance,
  recoveredSendId,
  recoveryDraftCmid,
  recoveryDraftMatchesEcho,
  retryDeliveryAttempt,
  returnLabelForHome,
  statusAfterExplicitSend,
  unconfirmedSendDisposition,
} from "./localFirstDelivery.ts";
import type { Attachment } from "./attachments.ts";
import { retainDepartedOutgoing } from "./outgoingDelivery.ts";

test("failed sends return to the list they left", () => {
  assertEquals(homeForOrigin("composer"), "draft");
  assertEquals(homeForOrigin("draft"), "draft");
  assertEquals(homeForOrigin("queue"), "queue");
  assertEquals(returnLabelForHome("draft"), "Return to drafts");
  assertEquals(returnLabelForHome("queue"), "Return to queue");
});

test("a first offline attempt waits instead of failing", () => {
  assertEquals(firstDeliveryAttempt(false), {
    status: "pending",
    armConfirmationTimeout: false,
  });
  assertEquals(firstDeliveryAttempt(true), {
    status: "sending",
    armConfirmationTimeout: true,
  });
});

test("an explicit retry that still has no network becomes a failure", () => {
  assertEquals(retryDeliveryAttempt(false), {
    status: "failed",
    armConfirmationTimeout: false,
  });
  assertEquals(retryDeliveryAttempt(true), {
    status: "sending",
    armConfirmationTimeout: true,
  });
});

test("every unconfirmed phase has explicit chrome", () => {
  assertEquals(pendingSyncAppearance(undefined, false), "hidden");
  assertEquals(pendingSyncAppearance("committing", true), "saving");
  assertEquals(pendingSyncAppearance("committing", false), "saving");
  assertEquals(pendingSyncAppearance("pending", true), "syncing");
  assertEquals(pendingSyncAppearance("pending", false), "syncing");
  assertEquals(pendingSyncAppearance("sending", false), "syncing");
  assertEquals(pendingSyncAppearance("sending", true), "sending");
  assertEquals(pendingSyncAppearance("failed", true), "failed");
});

test("a connected row that never leaves the tab is given an escape", () => {
  assertEquals(deliveryStallMs("pending", true), CONNECTED_PENDING_STALL_MS);
  // Waiting IS the contract while the socket is down; a deadline here would
  // call a healthy queued prompt a failure.
  assertEquals(deliveryStallMs("pending", false), null);
});

test("a durability barrier that never settles still releases the row", () => {
  // IndexedDB has no timeout of its own: a `versionchange` blocked by another
  // tab leaves the write unresolved, and being offline changes nothing about a
  // local write.
  assertEquals(deliveryStallMs("committing", true), COMMITTING_STALL_MS);
  assertEquals(deliveryStallMs("committing", false), COMMITTING_STALL_MS);
});

test("sending always needs an acknowledgement deadline, even after a socket bounce", () => {
  // Reconciliation keeps the same timer if it exists, and re-arms a lost
  // timer. Its callback defers while offline instead of failing the row.
  assertEquals(deliveryStallMs("sending", true), SENDING_STALL_MS);
  assertEquals(deliveryStallMs("sending", false), SENDING_STALL_MS);
  assertEquals(SENDING_STALL_MS, 60_000);
});

test("terminal phases need no deadline", () => {
  assertEquals(deliveryStallMs("failed", true), null);
  assertEquals(deliveryStallMs(undefined, true), null);
});

test("the stall deadline outlasts an ordinary reconnect", () => {
  // The reconnect replay is the primary recovery; the deadline only catches the
  // row that replay could not carry, so it must not preempt it.
  assert(CONNECTED_PENDING_STALL_MS > 10_000);
});

test("an explicit send paints loading as soon as the frame leaves", () => {
  assertEquals(statusAfterExplicitSend(true), "sending");
  assertEquals(statusAfterExplicitSend(false), "pending");
});

test("idle prompts go to the transcript, online or not; everything else is durable queue", () => {
  assertEquals(destinationForPrompt(true, true), "transcript");
  assertEquals(destinationForPrompt(false, true), "queue");
  assertEquals(destinationForPrompt(true, false), "queue");
});

test("return is offered on queue cards and on drafts that came from the queue", () => {
  assertEquals(canReturnFromPendingRow("queued", "composer"), true);
  assertEquals(canReturnFromPendingRow("queued", "draft"), true);
  assertEquals(canReturnFromPendingRow("draft", "queue"), true);
  assertEquals(canReturnFromPendingRow("draft", "composer"), false);
  assertEquals(canReturnFromPendingRow("draft", "draft"), false);
});

test("a timed-out transcript prompt is parked in drafts, not held as an error", () => {
  for (const phase of ["sending", "pending", "failed"] as const) {
    assertEquals(
      unconfirmedSendDisposition({
        mutation: "submitPrompt",
        phase,
        refused: false,
      }),
      "draft",
    );
  }
});

test("refusals, wedged local writes, and queue work stay held", () => {
  assertEquals(
    unconfirmedSendDisposition({
      mutation: "submitPrompt",
      phase: "sending",
      refused: true,
    }),
    "hold",
  );
  assertEquals(
    unconfirmedSendDisposition({
      mutation: "submitPrompt",
      phase: "committing",
      refused: false,
    }),
    "hold",
  );
  for (
    const mutation of [
      "addQueue",
      "frontQueue",
      "forceQueue",
      "addDraft",
      "activateDraft",
    ]
  ) {
    assertEquals(
      unconfirmedSendDisposition({
        mutation,
        phase: "sending",
        refused: false,
      }),
      "hold",
    );
  }
});

test("parking one send twice reuses the same draft", () => {
  assertEquals(recoveryDraftCmid("cmid-1"), "recovery-cmid-1");
  assertEquals(recoveryDraftCmid("cmid-1"), recoveryDraftCmid("cmid-1"));
});

test("a late echo retires only an untouched recovery draft", () => {
  const parked = { text: "iloader is ready", attachments: 0 };
  assert(
    lateEchoRetiresRecoveryDraft(parked, {
      text: "iloader is ready",
      attachments: [],
    }),
  );
  assertEquals(
    lateEchoRetiresRecoveryDraft(parked, {
      text: "iloader is ready, now pair",
      attachments: [],
    }),
    false,
  );
  assertEquals(
    lateEchoRetiresRecoveryDraft(parked, {
      text: "iloader is ready",
      attachments: [{}],
    }),
    false,
  );
});

test("a delivery deadline waits out frozen, hidden, offline and resuming time", () => {
  const settled = {
    armedAt: 0,
    delayMs: 60_000,
    now: 60_000,
    visible: true,
    connectedSince: 0,
    visibleSince: 0,
    settleMs: 10_000,
  };
  assertEquals(deliveryDeadlineDeferred(settled), false);
  // iOS runs a frozen timer on resume long after it was due.
  assertEquals(deliveryDeadlineDeferred({ ...settled, now: 600_000 }), true);
  assertEquals(deliveryDeadlineDeferred({ ...settled, visible: false }), true);
  assertEquals(deliveryDeadlineDeferred({ ...settled, connectedSince: null }), true);
  assertEquals(deliveryDeadlineDeferred({ ...settled, connectedSince: 55_000 }), true);
  assertEquals(deliveryDeadlineDeferred({ ...settled, visibleSince: 55_000 }), true);
});

test("recovery drafts map back to the parked send and match its echo", () => {
  assertEquals(recoveredSendId(recoveryDraftCmid("cmid-1")), "cmid-1");
  assertEquals(recoveredSendId("cmid-1"), null);
  assertEquals(recoveredSendId("recovery-"), null);
  assert(recoveryDraftMatchesEcho("hello\n world", "hello world"));
  assert(!recoveryDraftMatchesEcho("hello world, edited", "hello world"));
});

test("an anonymous server recovery draft already preserves the timed-out send", () => {
  const row = { text: "按你建议做", attachments: [] };
  const server = { ...row, id: "recovery-q8849" };
  assert(hasRecoveryDraftForSend([server], "c-original", row));
  assert(!hasRecoveryDraftForSend([{ ...server, id: "q8849" }], "c-original", row));
  assert(!hasRecoveryDraftForSend([{ ...server, text: "a different message" }], "c-original", row));
  assert(!hasRecoveryDraftForSend([{ ...server, cmid: "recovery-c-other" }], "c-original", row));
  // The deterministic client recovery identity still wins over text edits.
  assert(hasRecoveryDraftForSend([{
    ...server, text: "edited", cmid: "recovery-c-original",
  }], "c-original", row));
});

test("anonymous recovery matching compares attachment payloads and inline text blocks", () => {
  const image: Attachment = {
    id: "image-local",
    name: "screenshot.png",
    mimeType: "image/png",
    isImage: true,
    block: { type: "image", data: "YWJj", mimeType: "image/png" },
  };
  const original = { text: "before ![image](cowboy-att:image-local) after", attachments: [image] };
  const server = {
    id: "recovery-q1",
    text: "before \n after",
    attachments: [{ ...image, id: "reconstructed-image" }],
    rawContent: [
      { text: "before ", type: "text" },
      { mimeType: "image/png", type: "image", data: "YWJj" },
      { type: "text", text: " after" },
    ],
  };
  assert(hasRecoveryDraftForSend([server], "c-original", original));
  assert(!hasRecoveryDraftForSend([server], "c-original", {
    ...original, attachments: [{ ...image, block: { ...image.block, data: "ZGVm" } }],
  }));
  assert(!hasRecoveryDraftForSend([server], "c-original", {
    ...original, text: original.text.replace(" after", " elsewhere"),
  }));
});

test("departed outgoing rows stop lingering when they have been parked", () => {
  const row = { id: "q1", cmid: "c-original", text: "hello", attachments: [] };
  const lingering = retainDepartedOutgoing([row], [], [], [], () => false, 100);
  assertEquals(lingering.length, 1);
  for (const draft of [
    { id: "recovery-q2", text: row.text, attachments: [] },
    { ...row, id: "q2", cmid: "recovery-c-original" },
  ]) {
    assertEquals(retainDepartedOutgoing([], lingering, [], [draft], () => false, 200), []);
  }
  // An unrelated normal draft with the same text must not hide an outgoing send.
  assertEquals(retainDepartedOutgoing([], lingering, [], [
    { id: "q2", text: row.text, attachments: [] },
  ], () => false, 200).length, 1);
});
