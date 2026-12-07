import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import type { QueuedMessage } from "../store.ts";
import {
  buildToolbarPresentation,
  type NewPromptCallbacks,
} from "./useDesktopBufferActions.ts";

const NEW_PROMPT: NewPromptCallbacks = {
  sendable: true,
  canInsert: true,
  canJumpFront: false,
  canForce: false,
  canCurrentTurn: false,
  pending: false,
  progress: false,
  sendLabel: "Send",
  sendDescription: "Send prompt",
  unavailableReason: "",
  onAttach: () => {},
  onJumpFront: () => {},
  onForce: () => {},
  onCurrentTurn: () => {},
  onSubmit: () => {},
  getText: () => "",
};

const ROW: QueuedMessage = { id: "row-1", text: "hello", attachments: [] };

test("pending edits save, recovered drafts cannot deliver, and a new prompt never parks", () => {
  const queued = buildToolbarPresentation(
    {
      activeBuffer: { kind: "queued", id: "row-1", origin: "list", entryMode: "insert" },
      resolvedRow: ROW,
      bufferMeta: { sendable: true, dirty: true, saving: false, scheduled: false },
      queue: [ROW],
      newPrompt: NEW_PROMPT,
    },
    true,
  );
  assertEquals(queued.primaryAction, "save");
  assertEquals(queued.sendLabel, "Save");
  assertEquals(queued.sendIconKind, "check");

  const draftIdle = buildToolbarPresentation(
    {
      activeBuffer: { kind: "draft", id: "row-1", origin: "list", entryMode: "insert" },
      resolvedRow: ROW,
      bufferMeta: { sendable: true, dirty: false, saving: false, scheduled: false },
      queue: [],
      newPrompt: NEW_PROMPT,
    },
    false,
  );
  assertEquals(draftIdle.primaryAction, "save");
  assertEquals(draftIdle.sendLabel, "Save");
  assertEquals(draftIdle.canForce, false);
  assertEquals(draftIdle.canJumpFront, false);

  const draftBusy = buildToolbarPresentation(
    {
      activeBuffer: { kind: "draft", id: "row-1", origin: "list", entryMode: "insert" },
      resolvedRow: ROW,
      bufferMeta: { sendable: true, dirty: false, saving: false, scheduled: false },
      queue: [],
      newPrompt: NEW_PROMPT,
    },
    true,
  );
  assertEquals(draftBusy.primaryAction, "save");
  assertEquals(draftBusy.sendLabel, "Save");
  assertEquals(draftBusy.canForce, false);

  const scheduled = buildToolbarPresentation(
    {
      activeBuffer: { kind: "draft", id: "row-1", origin: "list", entryMode: "insert" },
      resolvedRow: ROW,
      bufferMeta: { sendable: true, dirty: true, saving: false, scheduled: true },
      queue: [],
      newPrompt: NEW_PROMPT,
    },
    false,
  );
  assertEquals(scheduled.primaryAction, "save");
  assertEquals(scheduled.sendable, false);
  assertEquals(scheduled.canSave, false);
  assertEquals(scheduled.canForce, false);

  const fresh = buildToolbarPresentation(
    {
      activeBuffer: { kind: "new" },
      resolvedRow: null,
      bufferMeta: { sendable: false, dirty: false, saving: false, scheduled: false },
      queue: [],
      newPrompt: NEW_PROMPT,
    },
    false,
  );
  assertEquals(fresh.primaryAction, "submit");
  assertEquals(fresh.canSave, false);
});
