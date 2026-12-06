import { test } from "bun:test";
import { assertEquals, assertStrictEquals } from "../../tools/test-assert.ts";
import { latestAvailableCommands } from "./agentCommands";
import { derive, latestPendingPermission, latestPlan, linkTimeline } from "./derive";
import type { Envelope } from "./protocol";
import {
  retainedEventCountForRows,
  retainTimelineState,
} from "./timelineRetention";

const update = (seq: number, sessionUpdate: string, extra = {}): Envelope => ({
  session_id: "s",
  seq,
  kind: "update",
  update: { sessionUpdate, ...extra },
});

test("retention preserves stateful UI checkpoints outside the render tail", () => {
  const timeline: Envelope[] = [
    update(1, "available_commands_update", {
      availableCommands: [{ name: "compact", description: "Compact" }],
    }),
    update(2, "plan", { entries: [{ content: "Ship", status: "in_progress" }] }),
    {
      session_id: "s",
      seq: 3,
      kind: "permission_request",
      request_id: "p",
      tool_call: { title: "Deploy" },
      options: [],
    },
    ...Array.from({ length: 8 }, (_, index) => update(index + 4, "agent_message_chunk")),
  ];
  const retained = retainTimelineState(timeline, 3);

  assertEquals(retained.recentStartSeq, 9);
  assertEquals(latestPlan(retained.events)?.entries[0]?.content, "Ship");
  assertEquals(latestAvailableCommands(retained.events)[0]?.name, "compact");
  assertEquals(latestPendingPermission(retained.events)?.requestId, "p");
  assertEquals(retained.events.slice(-3).map((event) => event.seq), [9, 10, 11]);
});

test("retention keeps the marker that supersedes an older plan", () => {
  const timeline: Envelope[] = [
    update(1, "plan", { entries: [{ content: "Old", status: "completed" }] }),
    update(2, "user_message_chunk"),
    ...Array.from({ length: 5 }, (_, index) => update(index + 3, "agent_message_chunk")),
  ];

  const plan = latestPlan(retainTimelineState(timeline, 2).events);
  assertEquals(plan?.supersededByUserTurn, true);
});

test("retention shares unchanged render rows across a history trim", () => {
  const timeline = Array.from({ length: 8 }, (_, index) =>
    update(index + 1, index % 2 === 0 ? "user_message_chunk" : "agent_message_chunk", {
      content: { type: "text", text: `message ${index}` },
    })
  );
  const before = derive(timeline);
  const retained = retainTimelineState(timeline, 4);
  const after = derive(linkTimeline(retained.events, timeline));

  assertEquals(after.map((item) => item.key), ["5", "6", "7", "8"]);
  for (const item of after) {
    assertStrictEquals(item, before.find((candidate) => candidate.key === item.key));
  }
});

test("retention sizes a tool-heavy event tail by visible rows", () => {
  const calls = Array.from({ length: 80 }, (_, index) =>
    update(index + 1, "tool_call", {
      toolCallId: `tool-${index}`,
      title: `Tool ${index}`,
      status: "pending",
    })
  );
  const updates = Array.from({ length: 120 }, (_, index) =>
    update(index + 81, "tool_call_update", {
      toolCallId: `tool-${index % 80}`,
      status: "completed",
    })
  );
  const timeline = [...calls, ...updates];
  const retain = retainedEventCountForRows(timeline, 120, 48);
  const retained = retainTimelineState(timeline, retain).events;

  assertEquals(retain, 168);
  assertEquals(derive(retained).length, 48);
});

test("retention preserves settlement after the human supersession", () => {
  const timeline: Envelope[] = [
    update(1, "plan", { entries: [{ content: "Old", status: "in_progress" }] }),
    update(2, "user_message_chunk"),
    { session_id: "s", seq: 3, kind: "turn_end", stop_reason: "end_turn" },
    update(4, "user_message_chunk"),
    update(5, "agent_message_chunk"),
    update(6, "agent_message_chunk"),
  ];
  assertEquals(latestPlan(retainTimelineState(timeline, 2).events)?.supersededTurnEnded, true);
});
