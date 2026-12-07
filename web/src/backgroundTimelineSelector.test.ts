import { test } from "bun:test";
import assert from "node:assert/strict";
import { createBackgroundTimelineSelector } from "./useBackgroundTasks";
import { derive, pendingPermissions } from "./derive";
import type { Envelope } from "./protocol";
import { handle, streamingTimelineIdentity } from "./store/inbound";
import { rt } from "./store/state";

const update = (seq: number, kind: string): Envelope => ({
  session_id: "s", seq, kind: "update", update: { sessionUpdate: kind },
});

test("streaming preserves both derivation inputs, even with coalescing", () => {
  const select = createBackgroundTimelineSelector(false);
  const initial = [update(1, "cowboy_subagent")];
  const first = select(initial);
  let timeline = initial;
  for (const kind of ["agent_message_chunk", "agent_thought_chunk", "usage_update"]) {
    timeline = [...timeline, update(timeline.length + 1, kind)];
    assert.strictEqual(select(timeline), first);
  }
  const coalesced = [...timeline.slice(0, -1), update(5, "agent_message_chunk")];
  const token = {};
  streamingTimelineIdentity.set(timeline, token);
  streamingTimelineIdentity.set(coalesced, token);
  assert.strictEqual(select(coalesced), first);
  // An interior correction with identical endpoints is not an append.
  assert.notStrictEqual(select([update(1, "cowboy_call_anchor"), ...timeline.slice(1)]), first);
});

test("background and permission changes preserve the full permission fold", () => {
  const select = createBackgroundTimelineSelector(false);
  const supplied = createBackgroundTimelineSelector(true);
  const events: Envelope[] = [
    update(1, "cowboy_subagent"),
    update(2, "cowboy_call_anchor"),
    update(3, "tool_call"),
    { session_id: "s", seq: 4, kind: "permission_request", request_id: "r", tool_call: { toolCallId: "t" }, options: [] },
    { session_id: "s", seq: 5, kind: "update", update: { sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed" } },
    { session_id: "s", seq: 6, kind: "permission_request", request_id: "r", tool_call: {}, options: [] },
    { session_id: "s", seq: 7, kind: "permission_resolved", request_id: "r", option_id: "allow" },
    { session_id: "s", seq: 8, kind: "turn_end", stop_reason: "end_turn" },
    { session_id: "s", seq: 9, kind: "lifecycle", status: "exited", detail: null },
  ];
  let previous = select([]);
  for (let i = 1; i <= events.length; i++) {
    const timeline = events.slice(0, i);
    const next = select(timeline);
    assert.notStrictEqual(next, previous);
    assert.deepEqual(pendingPermissions(next.permissions), pendingPermissions(timeline));
    assert.deepEqual(pendingPermissions(supplied(timeline).permissions), pendingPermissions(timeline));
    assert.equal(supplied(timeline).background.length, 0);
    assert.deepEqual(derive(next.background), derive(timeline.filter(event => event.kind === "lifecycle" || (event.kind === "update" && ["cowboy_subagent", "cowboy_call_anchor", "tool_call", "tool_call_update"].includes(event.update.sessionUpdate)))));
    previous = next;
  }
});

test("uncached events leave store state reference unchanged", () => {
  const before = rt.state;
  handle({ type: "event", envelope: { ...update(100, "usage_update"), session_id: "uncached-selector-test" } });
  assert.strictEqual(rt.state, before);
});
