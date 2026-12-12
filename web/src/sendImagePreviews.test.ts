import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import type { Envelope } from "./protocol.ts";
import {
  envelopeCompletesPromptEcho,
  promptEchoReadyToReplaceOptimistic,
  promptEchoText,
  promptsEchoedBeforeReceipt,
  retainUnpresentedOptimistic,
  sendImagePreviews,
} from "./sendImagePreviews.ts";

function envelope(
  seq: number,
  type: "image" | "text",
  cmid?: string,
): Envelope {
  return {
    session_id: "s1",
    seq,
    kind: "update",
    ...(cmid !== undefined ? { cmid } : {}),
    update: {
      sessionUpdate: "user_message_chunk",
      content: type === "image"
        ? { type: "image", url: "/api/artifacts/shot.jpg" }
        : { type: "text", text: "caption" },
    },
  };
}

const imageMessage = {
  cmid: "c1",
  attachments: [{ isImage: true }],
};

test("text-first echoes keep the optimistic image until the image block lands", () => {
  assertEquals(
    promptEchoReadyToReplaceOptimistic(imageMessage, [
      envelope(1, "text", "c1"),
    ]),
    false,
  );
  assertEquals(
    promptEchoReadyToReplaceOptimistic(imageMessage, [
      envelope(1, "text", "c1"),
      envelope(2, "image"),
    ]),
    true,
  );
});

test("image-first echoes can replace once the image block is present", () => {
  assertEquals(
    promptEchoReadyToReplaceOptimistic(imageMessage, [
      envelope(1, "image", "c1"),
    ]),
    true,
  );
});

test("text-only sends replace on the first tagged echo", () => {
  assertEquals(
    promptEchoReadyToReplaceOptimistic({ cmid: "c1", attachments: [] }, [
      envelope(1, "text", "c1"),
    ]),
    true,
  );
});

test("a tagged but unrenderable image echo cannot replace the overlay", () => {
  const emptyImage: Envelope = {
    session_id: "s1",
    seq: 1,
    cmid: "c1",
    kind: "update",
    update: {
      sessionUpdate: "user_message_chunk",
      content: { type: "image" },
    },
  };
  assertEquals(
    promptEchoReadyToReplaceOptimistic({ cmid: "c1", attachments: [] }, [
      emptyImage,
    ]),
    false,
  );
  assertEquals(
    promptEchoReadyToReplaceOptimistic(imageMessage, [emptyImage]),
    false,
  );
});

test("unpresented overlays linger until the presented timeline can replace them", () => {
  const overlay = { cmid: "c1", attachments: [] as { isImage?: boolean }[] };
  assertEquals(
    retainUnpresentedOptimistic([overlay], [], [], true),
    [overlay],
  );
  assertEquals(
    retainUnpresentedOptimistic([overlay], [], [
      envelope(1, "text", "c1"),
    ], true),
    [],
  );
  assertEquals(
    retainUnpresentedOptimistic([overlay], [overlay], [
      envelope(1, "text", "c1"),
    ], true),
    [overlay],
  );
});

test("a live presentation follows the store even when the echo lost its cmid", () => {
  // Echoes persisted before the submission ledger carry no cmid. Once the renderer
  // shows the canonical timeline, a retired overlay must not linger and hide
  // the next human prompt behind a repainted copy of this one.
  const overlay = { cmid: "c1", attachments: [{ isImage: true }] };
  const untagged = [envelope(1, "image"), envelope(2, "text")];
  assertEquals(retainUnpresentedOptimistic([overlay], [], untagged, true), [
    overlay,
  ]);
  assertEquals(retainUnpresentedOptimistic([overlay], [], untagged, false), []);
});

test("only agent work after the echo proves the whole prompt was echoed", () => {
  const update = (sessionUpdate: string): Envelope => ({
    session_id: "s1",
    seq: 3,
    kind: "update",
    update: { sessionUpdate },
  });
  assertEquals(envelopeCompletesPromptEcho(envelope(2, "text")), false);
  assertEquals(
    envelopeCompletesPromptEcho({
      session_id: "s1",
      seq: 3,
      kind: "lifecycle",
      status: "busy",
      detail: null,
    }),
    false,
  );
  assertEquals(envelopeCompletesPromptEcho(update("usage_update")), false);
  assertEquals(envelopeCompletesPromptEcho(update("agent_message_chunk")), true);
  assertEquals(envelopeCompletesPromptEcho(update("tool_call")), true);
  assertEquals(
    envelopeCompletesPromptEcho({
      session_id: "s1",
      seq: 3,
      kind: "turn_end",
      stop_reason: "Cancelled",
    }),
    true,
  );
});

test("only the previously presented live prompt can supply a local canonical handoff", () => {
  const attachments = [{
    id: "att-1",
    name: "shot.jpg",
    mimeType: "image/jpeg",
    isImage: true,
    previewUrl: "data:image/jpeg;base64,c2hvdA==",
    block: { type: "image" as const, data: "c2hvdA==", mimeType: "image/jpeg" },
  }];
  for (let i = 0; i < 100; i++) {
    const row = { cmid: `send-${i}`, text: "", attachments };
    assertEquals(sendImagePreviews([row]).get(row.cmid)?.[0]?.url, attachments[0]!.previewUrl);
    assertEquals(sendImagePreviews([{ ...row, status: "failed" }]).size, 0);
    assertEquals(sendImagePreviews([]).get(row.cmid), undefined);
  }
});

test("an adjacent send cannot supply the missing image of an earlier echo", () => {
  assertEquals(promptEchoReadyToReplaceOptimistic(imageMessage, [
    envelope(1, "text", "c1"),
    envelope(2, "image", "c2"),
  ]), false);
});

test("image-first captions and files remain on the local bubble until all content is present", () => {
  const message = { cmid: "c1", text: "caption", attachments: [{ isImage: true }, { isImage: false }] };
  const image = envelope(1, "image", "c1");
  const caption = envelope(3, "text");
  const file: Envelope = {
    session_id: "s1", seq: 4, kind: "update",
    update: { sessionUpdate: "user_message_chunk", content: { type: "resource_link", uri: "file:///notes.txt", name: "notes.txt" } },
  };
  const busy: Envelope = { session_id: "s1", seq: 2, kind: "lifecycle", status: "busy", detail: null };
  assertEquals(promptEchoReadyToReplaceOptimistic(message, [image]), false);
  assertEquals(promptEchoReadyToReplaceOptimistic(message, [image, busy, caption]), false);
  assertEquals(promptEchoReadyToReplaceOptimistic(message, [image, busy, caption, file]), true);
});

test("confirmed previews follow inline document order instead of attachment tray order", () => {
  const image = (id: string, data: string) => ({
    id, name: `${id}.png`, mimeType: "image/png", isImage: true,
    previewUrl: `data:image/png;base64,${data}`,
    block: { type: "image" as const, data, mimeType: "image/png" },
  });
  const missing = { ...image("missing", ""), previewUrl: "cowboy-att:missing" };
  const previews = sendImagePreviews([{
    cmid: "reordered",
    attachments: [image("first", "YQ=="), image("second", "Yg=="), missing],
    text: "![second](cowboy-att:second) ![missing](cowboy-att:missing) caption ![first](cowboy-att:first)",
  }]).get("reordered");
  assertEquals(previews?.map((entry) => entry?.url), ["data:image/png;base64,Yg==", undefined, "data:image/png;base64,YQ=="]);
});

test("the echoed text of a tagged prompt is recovered for draft retirement", () => {
  const events = [envelope(1, "text", "c1"), envelope(2, "image", "c1"), envelope(3, "text", "c2")];
  assertEquals(promptEchoText(events, "c1"), "caption");
  assertEquals(promptEchoText(events, "missing"), undefined);
});

const emptyQueue = { queue: [], drafts: [] };

test("a resend receipt retires a prompt whose echo predates the loaded window", () => {
  // The phone slept through the live echo; the reconnect snapshot tail starts
  // after it, and the outbox resend is acknowledged as a duplicate.
  const tail = [envelope(400, "text")];
  assertEquals(
    [...promptsEchoedBeforeReceipt(["c1"], emptyQueue, [{ cmid: "c1", text: "caption" }], tail)],
    ["c1"],
  );
});

test("a receipt for a held queue row is not an echo", () => {
  assertEquals(
    promptsEchoedBeforeReceipt(["c1"], { queue: [{ cmid: "c1" }], drafts: [] }, [{ cmid: "c1" }], []).size,
    0,
  );
  assertEquals(
    promptsEchoedBeforeReceipt(["c1"], { queue: [], drafts: [{ cmid: "c1" }] }, [{ cmid: "c1" }], []).size,
    0,
  );
});

test("a loaded echo still missing its image keeps the readiness wait", () => {
  const partial = [envelope(1, "text", "c1")];
  assertEquals(promptsEchoedBeforeReceipt(["c1"], emptyQueue, [imageMessage], partial).size, 0);
  const complete = [...partial, envelope(2, "image")];
  assertEquals(
    [...promptsEchoedBeforeReceipt(["c1"], emptyQueue, [imageMessage], complete)],
    ["c1"],
  );
});
