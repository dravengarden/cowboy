import { expect, test } from "bun:test";
import { currentCallApproval, receiveCallApproval } from "../../callApproval";
import { answerPresentedCall } from "./attentionCallService";
import { call } from "./testFixtures";

test("call service consumes only the shown request set and preserves a newer prompt", async () => {
  const before = globalThis.fetch;
  const request = call("test-attention-call", { request_ids: ["old"], prompt_revision: 2 });
  const refreshed = call(request.owner.sessionId, { request_ids: ["new"], prompt_revision: 3 });
  try {
    receiveCallApproval(request.owner.sessionId, request.approval);
    globalThis.fetch = (async (url, init) => {
      expect(String(url)).toBe("/api/sessions/test-attention-call/calls/approval");
      expect(JSON.parse(String(init?.body))).toEqual({
        decision: "once",
        presented: ["old"],
        prompt_revision: 2,
      });
      receiveCallApproval(request.owner.sessionId, refreshed.approval);
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    expect(await answerPresentedCall(request, "once")).toBe(true);
    expect(currentCallApproval(request.owner.sessionId)?.prompt_revision).toBe(3);
    globalThis.fetch = (async () => new Response(null, { status: 409 })) as typeof fetch;
    expect(await answerPresentedCall(refreshed, "once")).toBe(false);
    expect(currentCallApproval(request.owner.sessionId)).toBeNull();
  } finally {
    globalThis.fetch = before;
    receiveCallApproval(request.owner.sessionId, null);
  }
});
