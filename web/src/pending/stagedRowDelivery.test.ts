import { test } from "bun:test";
import assert from "node:assert/strict";
import type { QueuedMessage } from "../store/types";
import { deliverDraftRow, matchingDraftDeliverySource } from "./stagedRowDelivery";

const draft: QueuedMessage = {
  id: "draft",
  cmid: "creation",
  text: "Original message",
  attachments: [],
};

test("a listed draft delivery only reads the same confirmed unscheduled source", () => {
  const same = { ...draft };
  assert.equal(matchingDraftDeliverySource([same], draft), same);
  for (const changed of [
    { ...draft, id: "replacement" },
    { ...draft, cmid: "replacement" },
    { ...draft, text: "Edited by another client" },
    {
      ...draft,
      attachments: [
        {
          id: "file",
          name: "notes.txt",
          isImage: false,
          mimeType: "text/plain",
          block: {
            type: "resource",
            resource: { uri: "file:///notes.txt", text: "new attachment" },
          },
        },
      ],
    },
    { ...draft, schedule: { fire_at_ms: 10, delivery: "back" as const } },
    { ...draft, status: "pending" as const },
    { ...draft, currentTurn: true },
  ]) {
    assert.equal(matchingDraftDeliverySource([changed], draft), null);
  }
  const optimistic = { ...draft, id: "opt-creation" };
  assert.equal(matchingDraftDeliverySource([optimistic], optimistic), null);
  assert.equal(matchingDraftDeliverySource([], draft), null);
  assert.equal(
    matchingDraftDeliverySource([draft], {
      ...draft,
      schedule: { fire_at_ms: 10, delivery: "back" },
    }),
    null,
  );
});

test("legacy scheduled drafts cannot be delivered, even with a valid turn target", async () => {
  const scheduled = { ...draft, schedule: { fire_at_ms: 10, delivery: "front" as const } };
  const never = async () => {
    throw new Error("A scheduled row must not mutate delivery or pause");
  };
  for (const mode of ["back", "front", "steer", "wrap_up", "pause"] as const) {
    assert.equal(
      await deliverDraftRow(
        "session",
        () => scheduled,
        mode,
        { worker_epoch: "worker", turn_id: "turn" },
        false,
        { activate: never, steer: never, pause: never },
      ),
      false,
    );
  }
});
