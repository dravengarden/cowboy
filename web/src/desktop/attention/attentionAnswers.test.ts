import { expect, test } from "bun:test";
import { type AttentionAnswerPorts, createAttentionAnswers } from "./attentionAnswers";
import type { Envelope } from "../../protocol";
import { permissionReceipt } from "./permissionReceipt";
import { call, permission } from "./testFixtures";

function fixture(overrides: Partial<AttentionAnswerPorts> = {}) {
  let now = 1_000;
  let connected = true;
  let current = true;
  const timeline: Envelope[] = [];
  const sent: string[][] = [];
  const confirmed: string[] = [];
  const abandoned: string[] = [];
  const courses: string[][] = [];
  const failures: string[] = [];
  const answers = createAttentionAnswers({
    now: () => now,
    isCurrent: () => current,
    timeline: () => timeline,
    sendPermission: (request, option) => {
      if (connected) sent.push([request.owner.sessionId, request.item.requestId, option]);
      return connected;
    },
    answerCall: async () => true,
    sendCourse: async (session, text) => {
      courses.push([session, text]);
    },
    confirmed: (request) => confirmed.push(request.key),
    abandoned: (request) => abandoned.push(request.key),
    failedCourse: (sessionId) => {
      failures.push(sessionId);
    },
    ...overrides,
  });
  return {
    answers,
    timeline,
    sent,
    confirmed,
    abandoned,
    courses,
    failures,
    setConnected: (value: boolean) => {
      connected = value;
    },
    setCurrent: (value: boolean) => {
      current = value;
    },
    advance: (ms: number) => {
      now += ms;
      answers.reconcile();
    },
  };
}

function echo(session_id: string, option_id: string | null, seq = 2): Envelope {
  return { session_id, seq, kind: "permission_resolved", request_id: "request", option_id };
}

test("permission sends to its owner once, waits for the exact receipt, and survives a surface remount", () => {
  const f = fixture();
  const request = permission("child");
  f.answers.answerPermission(request, "yes");
  f.answers.answerPermission(request, "no");
  expect(f.sent).toEqual([["child", "request", "yes"]]);
  expect(f.answers.get(request.key).busyId).toBe("yes");
  f.answers.retain([]); // Peek -> Go may briefly unmount the card.
  expect(f.answers.get(request.key).busyId).toBe("yes");
  f.timeline.push(echo("parent", "yes"));
  f.answers.reconcile(false);
  expect(f.confirmed).toEqual([]);
  f.timeline.push(echo("child", "yes"));
  f.answers.reconcile();
  expect(f.confirmed).toEqual([request.key]);
  expect(f.answers.get(request.key).busyId).toBeNull();
});

test("summary disappearance before the permission echo keeps auto-return receipt eligible", () => {
  const f = fixture();
  const request = permission("child");
  f.answers.answerPermission(request, "yes");
  f.setCurrent(false);
  f.answers.reconcile(false);
  expect(f.answers.hasAttempt(request.key)).toBe(true);
  expect(f.abandoned).toEqual([]);
  f.timeline.push(echo("child", "yes"));
  f.answers.reconcile(false);
  expect(f.confirmed).toEqual([request.key]);
});

test("a sent request that vanishes without a receipt eventually abandons the return", () => {
  const f = fixture();
  const request = permission("child");
  f.answers.answerPermission(request, "yes");
  f.setCurrent(false);
  f.advance(10_000);
  expect(f.answers.hasAttempt(request.key)).toBe(false);
  expect(f.confirmed).toEqual([]);
  expect(f.abandoned).toEqual([request.key]);
});

test("an unsent answer retries, but not into a superseded request", () => {
  const f = fixture();
  const request = permission("child");
  f.setConnected(false);
  f.answers.answerPermission(request, "yes");
  expect(f.answers.get(request.key).notice).toContain("Not connected");
  f.advance(1_000);
  expect(f.sent).toEqual([]);
  f.setConnected(true);
  f.advance(1_000);
  expect(f.sent).toEqual([["child", "request", "yes"]]);

  const stale = fixture();
  stale.setConnected(false);
  stale.answers.answerPermission(request, "yes");
  stale.setCurrent(false);
  stale.setConnected(true);
  stale.advance(1_000);
  expect(stale.sent).toEqual([]);
  expect(stale.abandoned).toEqual([request.key]);
});

test("a timed-out sent answer is offered again, without speculative resend or return", () => {
  const f = fixture();
  const request = permission("child");
  f.answers.answerPermission(request, "yes");
  f.advance(10_000);
  expect(f.sent).toHaveLength(1);
  expect(f.answers.get(request.key).busyId).toBeNull();
  expect(f.answers.get(request.key).notice).toContain("not confirmed");
  expect(f.confirmed).toEqual([]);
  f.answers.answerPermission(request, "yes");
  expect(f.sent).toHaveLength(2);
});

test("different answer, clear, end or reused id are not confirmation", () => {
  const request = permission("child");
  expect(permissionReceipt(request, "yes", [echo("child", "no")])).toBe("obsolete");
  expect(
    permissionReceipt(request, "yes", [
      {
        session_id: "child",
        seq: 2,
        kind: "permission_request",
        request_id: "request",
        options: [],
        tool_call: {},
      },
      echo("child", "yes", 3),
    ]),
  ).toBe("obsolete");
  expect(
    permissionReceipt(request, "yes", [
      { session_id: "child", seq: 2, kind: "turn_end", stop_reason: "end_turn" },
      echo("child", "yes", 3),
    ]),
  ).toBe("obsolete");
  expect(
    permissionReceipt(request, "yes", [
      { session_id: "child", seq: 2, kind: "update", update: { sessionUpdate: "context_cleared" } },
      echo("child", "yes", 3),
    ]),
  ).toBe("obsolete");
  expect(permissionReceipt(request, "yes", [echo("child", "yes", 1)])).toBe("unconfirmed");
});

test("change course declines first, sends guidance only after the decline, then confirms", async () => {
  const f = fixture();
  const request = permission("child");
  f.answers.answerPermission(request, "no", "Try the other design");
  expect(f.sent).toEqual([["child", "request", "no"]]);
  expect(f.courses).toEqual([]);
  f.timeline.push(echo("child", "no"));
  f.answers.reconcile();
  expect(f.courses).toEqual([["child", "Try the other design"]]);
  expect(f.answers.hasAttempt(request.key)).toBe(true);
  await Promise.resolve();
  expect(f.confirmed).toEqual([request.key]);
  expect(f.answers.hasAttempt(request.key)).toBe(false);
});

test("a failed follow-up does not answer again or auto-return", async () => {
  const f = fixture({
    sendCourse: async () => {
      throw new Error("unconfirmed");
    },
  });
  const request = permission("child");
  f.answers.answerPermission(request, "no", "Follow-up");
  f.timeline.push(echo("child", "no"));
  f.answers.reconcile();
  await Promise.resolve();
  expect(f.confirmed).toEqual([]);
  expect(f.abandoned).toEqual([request.key]);
  expect(f.failures).toEqual(["child"]);
  expect(f.sent).toHaveLength(1);
});

test("form confirmation uses the redacted accept outcome rather than the typed values", () => {
  const request = permission("child", 1, {
    requestKind: "question",
    elicitation: { mode: "form", message: "Input", fields: [], autoResolutionMs: null },
  });
  expect(permissionReceipt(request, 'accept:{"token":"value"}', [echo("child", "accept")])).toBe(
    "confirmed",
  );
});

test("call answers bind to the presented revision; HTTP expiry is not success", async () => {
  const request = call("child");
  const observed: number[] = [];
  const f = fixture({
    answerCall: async (presented) => {
      observed.push(presented.approval.prompt_revision!);
      return false;
    },
  });
  f.answers.answerCall(request, "once");
  f.answers.answerCall(request, "session");
  await Promise.resolve();
  expect(observed).toEqual([1]);
  expect(f.confirmed).toEqual([]);
  expect(f.abandoned).toEqual([request.key]);
  const accepted = fixture();
  accepted.answers.answerCall(request, "once");
  await Promise.resolve();
  expect(accepted.confirmed).toEqual([request.key]);
});
