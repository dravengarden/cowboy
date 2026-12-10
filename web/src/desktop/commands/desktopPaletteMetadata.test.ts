import { test } from "bun:test";
import assert from "node:assert/strict";
import type { Envelope } from "../../protocol";
import { paletteBootstrapReading, paletteConversationExcerpt } from "./desktopPaletteMetadata";

function message(seq: number, role: "user" | "agent" | "agent_thought", text: string): Envelope {
  return {
    session_id: "s",
    seq,
    kind: "update",
    update: { sessionUpdate: `${role}_message_chunk`, content: { type: "text", text } },
  };
}

test("preview excerpts coalesce real message chunks and take the last assistant line, not other work", () => {
  const events: Envelope[] = [
    message(1, "user", "Verify "),
    message(2, "user", "the gate."),
    message(3, "agent", "First line.\n"),
    message(4, "agent", "Final result."),
    {
      session_id: "s",
      seq: 5,
      kind: "update",
      update: { sessionUpdate: "tool_call", toolCallId: "t", title: "Tool output" },
    },
    {
      session_id: "s",
      seq: 6,
      kind: "update",
      update: {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Internal thought" },
      },
    },
  ];
  assert.deepEqual(paletteConversationExcerpt(events), {
    user: "Verify the gate.",
    agent: "Final result.",
  });
  assert.deepEqual(paletteConversationExcerpt([]), {});
});

test("cold preview projects only the selected identity and queue counts, without installing snapshots", () => {
  const row = message(1, "user", "Selected prompt");
  const other = { ...row, session_id: "different" };
  const reading = paletteBootstrapReading(
    {
      messages: [
        { type: "snapshot", session_id: "different", events: [other], reached_start: true },
        { type: "snapshot", session_id: "s", events: [row, other], reached_start: true },
        {
          type: "config_options",
          session_id: "s",
          options: [{ id: "model", name: "Model", currentValue: "sol" }],
        },
        {
          type: "sync_patch",
          state: "queue:different",
          value: { queue: [], drafts: [] },
          version: 0,
          confirmed: [],
        },
        {
          type: "sync_patch",
          state: "queue:s",
          value: { queue: [1, 2], drafts: [1] },
          version: 1,
          confirmed: [],
        },
      ],
    },
    "s",
  );
  assert.deepEqual(reading.timeline, [row]);
  assert.equal(reading.options?.[0]?.currentValue, "sol");
  assert.equal(reading.queued, 2);
  assert.equal(reading.drafts, 1);
  assert.deepEqual(paletteBootstrapReading({ messages: [] }, "s"), {});
});
