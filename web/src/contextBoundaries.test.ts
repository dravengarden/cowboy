import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert";
import { contextBoundaryItem, isContextBoundary, isContextClear } from "./contextBoundaries";
import { contextRolloverCaption, type ContextRolloverView } from "./ContextRolloverSettings";
import { derive } from "./derive";
import type { Envelope } from "./protocol";
import { applyEnvelope } from "./storeTimeline";

test("a renewal keeps earlier rows and adds a fresh-context notice", () => {
  const timeline = [
    {
      kind: "update",
      seq: 1,
      update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "old ask" } },
    },
    {
      kind: "update",
      seq: 2,
      update: {
        sessionUpdate: "context_rolled_over",
        at: 5,
        idleMs: 7_200_000,
        contextUsed: 250_000,
      },
    },
    {
      kind: "update",
      seq: 3,
      update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "new ask" } },
    },
  ] as unknown as Envelope[];
  const items = derive(timeline);
  const notice = items.find((item) => item.kind === "notice");
  assert(notice && notice.kind === "notice");
  assertEquals(notice.title, "Fresh context");
  assert(notice.description?.includes("2.0 h idle"));
  assert(notice.description?.includes("250k tokens"));
  assertEquals(items.filter((item) => item.kind === "message").length, 2);
});

test("context boundaries keep fork and clear rows", () => {
  assertEquals(
    contextBoundaryItem({ sessionUpdate: "context_cleared", at: 9 }, "k")?.kind,
    "cleared",
  );
  assertEquals(contextBoundaryItem({ sessionUpdate: "cowboy_fork_origin" }, "k"), null);
  assertEquals(
    contextBoundaryItem(
      { sessionUpdate: "cowboy_fork_origin", sourceSessionId: "s", messageId: "m" },
      "k",
    ),
    { kind: "forked", key: "k", sourceSessionId: "s", sourceTitle: "", atMessage: true },
  );
});

test("the renewal caption explains the threshold, the off state and a due renewal", () => {
  const view: ContextRolloverView = {
    policy: { enabled: true, session_override: null, idle_minutes: 60, min_context_tokens: 80_000 },
    context_used: 1,
    idle_ms: 0,
    due: false,
  };
  assert(
    contextRolloverCaption(view).startsWith("After 1 h idle, when the context holds 80k+ tokens"),
  );
  assert(
    contextRolloverCaption({ ...view, policy: { ...view.policy, enabled: false } }).startsWith(
      "Off:",
    ),
  );
  assert(
    contextRolloverCaption({ ...view, due: true }).includes("next message starts a fresh context"),
  );
});

test("agent_switched_marker_renders_a_boundary", () => {
  const chunk = (seq: number, text: string): Envelope => ({
    session_id: "s", seq, kind: "update",
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
  });
  const marker: Envelope = {
    session_id: "s", seq: 2, kind: "update",
    update: {
      sessionUpdate: "agent_switched",
      fromAgent: { provider: "codex" },
      toAgent: { provider: "claude" },
      provider: "claude",
    },
  };
  const items = derive([chunk(1, "before"), marker, chunk(3, "after")]);
  assertEquals(items.map((item) => item.kind), ["message", "notice", "message"]);
  assertEquals(items[1], {
    kind: "notice", key: "2", severity: "info", title: "Fresh context",
    description: "Agent switched from codex to claude.",
  });
  assertEquals(contextBoundaryItem({ sessionUpdate: "agent_switched", provider: "claude" }, "k"),
    { kind: "notice", key: "k", severity: "info", title: "Fresh context", description: "Agent switched to claude." });
  assertEquals(isContextClear("agent_switched"), false);
  assertEquals(isContextBoundary("agent_switched"), true);
  assertEquals(isContextClear("context_cleared"), true);
  assertEquals(isContextBoundary("context_cleared"), true);
  assertEquals(isContextClear("context_rolled_over"), false);
  assertEquals(isContextBoundary("context_rolled_over"), true);
  assertEquals(isContextBoundary("user_message_chunk"), false);
});

test("native tool IDs and terminal aliases stay within each context", () => {
  for (const boundary of ["agent_switched", "context_rolled_over"]) {
    const event = (seq: number, update: Record<string, unknown> & { sessionUpdate: string }): Envelope =>
      ({ session_id: "s", seq, kind: "update", update });
    const old = event(1, { sessionUpdate: "tool_call", toolCallId: "same", title: "old", status: "completed" });
    const standalone = event(2, { sessionUpdate: "tool_call", toolCallId: "acp-terminal:shared", title: "old terminal", status: "completed" });
    const marker = event(3, { sessionUpdate: boundary });
    // An update before the new tool announcement must not rewrite the old tool.
    const early = event(4, { sessionUpdate: "tool_call_update", toolCallId: "same", title: "early", status: "in_progress" });
    const newTool = event(5, { sessionUpdate: "tool_call", toolCallId: "same", title: "new", status: "in_progress",
      content: [{ type: "terminal", terminalId: "shared" }] });
    const newTerminal = event(6, { sessionUpdate: "tool_call", toolCallId: "acp-terminal:shared", title: "new terminal" });
    const done = event(7, { sessionUpdate: "tool_call_update", toolCallId: "same", title: "new done", status: "completed" });
    const events = [old, standalone, marker, early, newTool, newTerminal, done];
    let timelines = new Map<string, Envelope[]>();
    for (const env of events) timelines = applyEnvelope(timelines, env);
    const live = timelines.get("s")!;
    assert(live[0] === old);
    assert(live[1] === standalone);
    assertEquals(live.map((env) => env.seq), [1, 2, 3, 4, 5, 6]);

    // Both the raw history fold and the coalesced live fold must preserve old
    // tool rows and collapse only the new context's associated terminal.
    for (const timeline of [events, live]) {
      const rows = derive(timeline).filter((item) => item.kind === "tool");
      assertEquals(rows.map((row) => [row.key, row.title, row.status]), [
        ["1", "old", "completed"],
        ["2", "old terminal", "completed"],
        ["5", "new done", "completed"],
      ]);
    }
  }
});
