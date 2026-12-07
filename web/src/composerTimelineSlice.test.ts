import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  composerTimelineSlice,
  sameComposerTimelineSlice,
  shouldShowPlanDock,
} from "./composerTimelineSlice";
import type { Envelope } from "./protocol";

const update = (seq: number, sessionUpdate: string, extra = {}): Envelope => ({
  session_id: "s",
  seq,
  kind: "update",
  update: { sessionUpdate, ...extra },
});

test("composer timeline slice ignores ordinary transcript churn", () => {
  const timeline: Envelope[] = [
    update(1, "available_commands_update", {
      availableCommands: [{ name: "compact", description: "Compact" }],
    }),
    update(2, "plan", {
      entries: [{ content: "Ship", status: "in_progress" }],
    }),
    {
      session_id: "s",
      seq: 3,
      kind: "permission_request",
      request_id: "permission-1",
      tool_call: { title: "Deploy" },
      options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
    },
  ];
  const before = composerTimelineSlice(timeline);
  const after = composerTimelineSlice([
    ...timeline,
    update(4, "agent_message_chunk", {
      messageId: "message-1",
      content: { type: "text", text: "streaming" },
    }),
    update(5, "agent_thought_chunk", {
      messageId: "thought-1",
      content: { type: "text", text: "thinking" },
    }),
    update(6, "tool_call", { toolCallId: "tool-1", title: "Inspect" }),
  ]);

  assert(sameComposerTimelineSlice(before, after));
  assertEquals(after.plan?.entries[0]?.content, "Ship");
  assertEquals(after.pendingPermission?.requestId, "permission-1");
  assertEquals(after.availableCommands[0]?.name, "compact");
});

test("composer timeline slice reacts to every composer-owned signal", () => {
  const base: Envelope[] = [
    update(1, "available_commands_update", {
      availableCommands: [{ name: "compact", description: "Compact" }],
    }),
    update(2, "plan", {
      entries: [{ content: "Ship", status: "in_progress" }],
    }),
    {
      session_id: "s",
      seq: 3,
      kind: "permission_request",
      request_id: "permission-1",
      tool_call: { title: "Deploy" },
      options: [],
    },
  ];
  const initial = composerTimelineSlice(base);

  const planChanged = composerTimelineSlice([
    ...base,
    update(4, "plan", { entries: [{ content: "Ship", status: "completed" }] }),
  ]);
  assert(!sameComposerTimelineSlice(initial, planChanged));

  const permissionChanged = composerTimelineSlice([
    ...base,
    {
      session_id: "s",
      seq: 5,
      kind: "permission_resolved",
      request_id: "permission-1",
      option_id: "allow",
    },
  ]);
  assert(!sameComposerTimelineSlice(initial, permissionChanged));

  const commandsChanged = composerTimelineSlice([
    ...base,
    update(6, "available_commands_update", {
      availableCommands: [{ name: "compress", description: "Compress" }],
    }),
  ]);
  assert(!sameComposerTimelineSlice(initial, commandsChanged));

  const compacting = composerTimelineSlice([
    ...base,
    update(7, "user_message_chunk", {
      content: { type: "text", text: "/compact" },
    }),
  ]);
  assert(!sameComposerTimelineSlice(initial, compacting));

  const completed = composerTimelineSlice([
    ...base,
    update(8, "agent_message_chunk", {
      content: { type: "text", text: "*Context compacted.*" },
    }),
  ]);
  assert(!sameComposerTimelineSlice(initial, completed));
  assertEquals(completed.completionSeq, 8);
});

test("context clear is a composer input-interaction boundary", () => {
  const before = composerTimelineSlice([
    update(1, "available_commands_update"),
  ]);
  const after = composerTimelineSlice([
    update(1, "available_commands_update"),
    update(2, "context_cleared"),
  ]);
  assertEquals(before.contextClearedSeq, 0);
  assertEquals(after.contextClearedSeq, 2);
  assert(!sameComposerTimelineSlice(before, after));
});

test("pending permissions are answered oldest first and counted", () => {
  const request = (seq: number, id: string): Envelope => ({
    session_id: "s",
    seq,
    kind: "permission_request",
    request_id: id,
    tool_call: { title: id },
    options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
  });
  const waiting: Envelope[] = [request(1, "first"), request(2, "second")];
  const both = composerTimelineSlice(waiting);
  assertEquals(both.pendingPermission?.requestId, "first");
  assertEquals(both.pendingPermissionCount, 2);

  const one = composerTimelineSlice([
    ...waiting,
    {
      session_id: "s",
      seq: 3,
      kind: "permission_resolved",
      request_id: "first",
      option_id: "allow",
    },
  ]);
  assertEquals(one.pendingPermission?.requestId, "second");
  assertEquals(one.pendingPermissionCount, 1);
  assert(!sameComposerTimelineSlice(both, one));
});

test("a request whose resolution never arrived stops waiting", () => {
  const request = (seq: number, id: string, tool: string): Envelope => ({
    session_id: "s",
    seq,
    kind: "permission_request",
    request_id: id,
    tool_call: { title: tool, toolCallId: tool },
    options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
  });
  const count = (timeline: Envelope[]): number =>
    composerTimelineSlice(timeline).pendingPermissionCount;

  // Its tool call finished: it was answered, the row was just lost.
  const ran: Envelope[] = [
    request(1, "1", "tool-a"),
    update(2, "tool_call_update", { toolCallId: "tool-a", status: "completed" }),
  ];
  assertEquals(count(ran), 0);

  // Progress on the tool is not an answer.
  assertEquals(
    count([
      request(1, "1", "tool-a"),
      update(2, "tool_call_update", {
        toolCallId: "tool-a",
        status: "in_progress",
      }),
    ]),
    1,
  );

  // The id is asked again by a new agent process: one request, the new one.
  const reused = composerTimelineSlice([
    request(1, "1", "tool-a"),
    request(2, "2", "tool-b"),
    request(3, "1", "tool-c"),
  ]);
  assertEquals(reused.pendingPermissionCount, 2);
  assertEquals(reused.pendingPermission?.title, "tool-b");

  // The turn ended, or the worker stopped: nobody is waiting.
  assertEquals(
    count([
      request(1, "1", "tool-a"),
      { session_id: "s", seq: 2, kind: "turn_end", stop_reason: "end_turn" },
    ]),
    0,
  );
  assertEquals(
    count([
      request(1, "1", "tool-a"),
      { session_id: "s", seq: 2, kind: "lifecycle", status: "exited", detail: null },
    ]),
    0,
  );
  assertEquals(
    count([
      request(1, "1", "tool-a"),
      { session_id: "s", seq: 2, kind: "lifecycle", status: "busy", detail: null },
    ]),
    1,
  );
});

test("plan dock excludes historical and settled superseded plans", () => {
  const event = update(10, "plan", { entries: [{ content: "Work", status: "in_progress" }] });
  const plan = composerTimelineSlice([event]).plan!;
  const args = { plan, dismissedPlanKey: null, initialFloorSeq: 10 };
  assert(shouldShowPlanDock(args));
  assert(!shouldShowPlanDock({ ...args, initialFloorSeq: 11 }));
  assert(!shouldShowPlanDock({ ...args, dismissedPlanKey: plan.key }));
  assert(!shouldShowPlanDock({ ...args, plan: null }));
  assert(!shouldShowPlanDock({ ...args, plan: { ...plan, supersededTurnEnded: true } }));
  assert(shouldShowPlanDock({ ...args, plan: { ...plan, supersededByUserTurn: true } }));
  assert(!shouldShowPlanDock({ ...args, plan: { ...plan, supersededByUserTurn: true,
    entries: [{ ...plan.entries[0]!, status: "completed" }] } }));
  assert(!sameComposerTimelineSlice(composerTimelineSlice([event]),
    composerTimelineSlice([{ ...event, seq: 11 }])));
});

test("appended ordinary streaming events reuse the cached slice", () => {
  let timeline = [update(1, "plan", { entries: [{ content: "Work", status: "in_progress" }] })];
  const original = composerTimelineSlice(timeline, "stream");
  for (const [kind, extra] of [
    ["agent_message_chunk", { content: { type: "text", text: "Hello world!" } }],
    ["agent_thought_chunk", { content: { type: "text", text: "Thinking" } }],
    ["tool_call", { toolCallId: "a" }],
    ["tool_call_update", { toolCallId: "a", status: "completed" }],
    ["usage_update", {}],
    ["current_mode_update", {}],
    ["config_option_update", {}],
  ] as const) {
    timeline = [...timeline, update(timeline.length + 1, kind, extra)];
    const incremental = composerTimelineSlice(timeline, "stream");
    assert(incremental === original);
    assertEquals(incremental, composerTimelineSlice([...timeline]));
  }
});

test("incremental timeline matches fresh derivation across structural and compaction boundaries", () => {
  const events: Envelope[] = [
    update(1, "available_commands_update", { availableCommands: [{ name: "compact" }] }),
    update(2, "plan", { entries: [{ content: "Work", status: "in_progress" }] }),
    update(3, "user_message_chunk", { content: { type: "text", text: "/compact" } }),
    update(4, "agent_message_chunk", { content: { type: "text", text: "Compact" } }),
    update(5, "agent_message_chunk", { content: { type: "text", text: "ing..." } }),
    update(6, "agent_message_chunk", { messageId: "complete", content: { type: "text", text: "*Context " } }),
    update(7, "agent_message_chunk", { messageId: "complete", content: { type: "text", text: "compacted.*" } }),
    update(8, "agent_message_chunk", { messageId: "complete", content: { type: "text", text: " More text." } }),
    { session_id: "s", seq: 9, kind: "permission_request", request_id: "r", tool_call: { toolCallId: "a" }, options: [] },
    update(10, "tool_call_update", { toolCallId: "a", status: "completed" }),
    { session_id: "s", seq: 11, kind: "permission_resolved", request_id: "r", option_id: "allow" },
    update(12, "compaction_update", { compactionId: "c", status: "in_progress" }),
    update(13, "compaction_summary_chunk", { compactionId: "c", content: { type: "text", text: "summary" } }),
    update(14, "compaction_update", { compactionId: "c", status: "completed" }),
    update(15, "notice", { title: "Note" }),
    update(16, "cowboy_subagent"),
    update(17, "cowboy_call_anchor", { callId: "call" }),
    update(18, "cowboy_fork_origin"),
    update(19, "context_rolled_over"),
    update(20, "context_cleared"),
    { session_id: "s", seq: 21, kind: "turn_end", stop_reason: "end_turn" },
    { session_id: "s", seq: 22, kind: "lifecycle", status: "exited", detail: null },
    update(23, "future_unknown_update"),
  ];
  for (let i = 1; i <= events.length; i++) {
    const timeline = events.slice(0, i);
    assertEquals(composerTimelineSlice(timeline, "boundaries"), composerTimelineSlice([...timeline]));
  }
});

test("same endpoint identity does not hide an interior correction in a batched frame", () => {
  const first = update(1, "usage_update");
  const last = update(3, "usage_update");
  const base = [first, update(2, "plan", { entries: [{ content: "Before", status: "in_progress" }] }), last];
  composerTimelineSlice(base, "correction");
  const changed = [first, update(2, "plan", { entries: [{ content: "After", status: "completed" }] }), last, update(4, "usage_update")];
  assertEquals(composerTimelineSlice(changed, "correction"), composerTimelineSlice([...changed]));
});

test("coalesced ordinary assistant text keeps slice identity but a growing notice is rederived", () => {
  const text = (value: string) => update(2, "agent_message_chunk", {
    messageId: "m", content: { type: "text", text: value },
  });
  const first = update(1, "usage_update");
  const initial = composerTimelineSlice([first, text("Hello")], "coalesced");
  const next = [first, text("Hello world!")];
  assert(composerTimelineSlice(next, "coalesced") === initial);
  assertEquals(composerTimelineSlice(next, "coalesced"), composerTimelineSlice([...next]));
  composerTimelineSlice([first, text("Context comp")], "coalesced");
  const notice = [first, text("Context compacted.")];
  assertEquals(composerTimelineSlice(notice, "coalesced").completionSeq, 2);
  const grown = [first, text("Context compacted. More text.")];
  assertEquals(composerTimelineSlice(grown, "coalesced").completionSeq, 0);
});
