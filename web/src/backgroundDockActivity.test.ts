import { test } from "bun:test";
import assert from "node:assert/strict";
import { latestSessionActivity } from "./backgroundDockActivity";
import type { Envelope } from "./protocol";
import { readSessionActivity } from "./api/sessionActivity";

function update(sessionUpdate: string, fields: Record<string, unknown> = {}): Envelope {
  return { session_id: "fixture", seq: 1, kind: "update", update: { sessionUpdate, ...fields } };
}

test("activity projection joins the latest visible agent line and uses tool titles, not hidden content", () => {
  const events = [
    update("user_message_chunk", { content: { type: "text", text: "prompt" } }),
    update("agent_message_chunk", { content: { type: "text", text: "Earlier line\nChecking " } }),
    update("agent_message_chunk", { content: { type: "text", text: "the build\n" } }),
    update("agent_thought_chunk", { content: { type: "text", text: "not a preview" } }),
  ];
  assert.equal(latestSessionActivity(events), "Checking the build");
  events.push(update("tool_call", { title: "Run tests", rawInput: { command: "not a preview" } }));
  events.push(update("tool_call_update", { status: "in_progress" }));
  assert.equal(latestSessionActivity(events), "Run tests");
  assert.equal(latestSessionActivity([...events, update("user_message_chunk")]), "");
  assert.equal(
    latestSessionActivity([
      ...events,
      { kind: "turn_end", session_id: "fixture", seq: 2, stop_reason: "end_turn" },
    ]),
    "",
  );
  assert.equal(
    latestSessionActivity([...events, ...Array.from({ length: 64 }, () => update("usage_update"))]),
    "",
  );
  const long = update("agent_message_chunk", {
    content: { type: "text", text: "測".repeat(2000) },
  });
  assert.equal(latestSessionActivity([long]).length, 320);
});

test("activity-only read is bounded and compatible with ordinary legacy session info", async () => {
  const original = globalThis.fetch;
  let response: unknown = { activity_preview: "Running verification" };
  const controller = new AbortController();
  globalThis.fetch = ((input, init) => {
    assert.equal(input, "/api/sessions/child%2Fid/info?activity_only=true");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.signal, controller.signal);
    return Promise.resolve(Response.json(response));
  }) as typeof fetch;
  try {
    assert.equal(await readSessionActivity("child/id", controller.signal), "Running verification");
    response = { id: "child/id", event_count: 50 };
    assert.equal(await readSessionActivity("child/id", controller.signal), undefined);
    response = { activity_preview: "" };
    assert.equal(await readSessionActivity("child/id", controller.signal), "");
  } finally {
    globalThis.fetch = original;
  }
});
