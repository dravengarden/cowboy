import { test } from "bun:test";
import assert from "node:assert/strict";
import type { QueuedMessage } from "../store/types";
import {
  clearLoadedRecoveredDraft,
  retireLoadedRecoveredDraft,
  trackLoadedRecoveredDraftForTest,
} from "./loadRecoveredDraft";

function draftRow(overrides: Partial<QueuedMessage> = {}): QueuedMessage {
  return {
    id: "recovery-q9052",
    cmid: "recovery-q9052",
    text: "Recovered prompt text",
    attachments: [],
    ...overrides,
  };
}

test("retireLoadedRecoveredDraft removes the unchanged recovered draft once sent", () => {
  const row = draftRow();
  const dropped: string[] = [];
  trackLoadedRecoveredDraftForTest("sess-1", row);

  const retired = retireLoadedRecoveredDraft("sess-1", {
    readDrafts: () => [row],
    dropDraft: async (_sid, id) => {
      dropped.push(id);
    },
  });

  assert.equal(retired, true);
  assert.deepEqual(dropped, ["recovery-q9052"]);
  // Calling a second time is a no-op because the origin was consumed.
  assert.equal(
    retireLoadedRecoveredDraft("sess-1", {
      readDrafts: () => [row],
      dropDraft: async (_sid, id) => {
        dropped.push(id);
      },
    }),
    false,
  );
  assert.deepEqual(dropped, ["recovery-q9052"]);
});

test("retireLoadedRecoveredDraft keeps the draft when another tab edited it or after explicit clear", () => {
  const row = draftRow();
  const dropped: string[] = [];
  trackLoadedRecoveredDraftForTest("sess-2", row);

  const retiredEdited = retireLoadedRecoveredDraft("sess-2", {
    readDrafts: () => [{ ...row, text: "Edited elsewhere" }],
    dropDraft: async (_sid, id) => {
      dropped.push(id);
    },
  });
  assert.equal(retiredEdited, false);
  assert.deepEqual(dropped, []);

  trackLoadedRecoveredDraftForTest("sess-3", row);
  clearLoadedRecoveredDraft("sess-3");
  const retiredCleared = retireLoadedRecoveredDraft("sess-3", {
    readDrafts: () => [row],
    dropDraft: async (_sid, id) => {
      dropped.push(id);
    },
  });
  assert.equal(retiredCleared, false);
  assert.deepEqual(dropped, []);
});
