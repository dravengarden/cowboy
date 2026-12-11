import { apiFetchStatus } from "../../api/httpClient";
import {
  type CallApprovalDecision,
  callApprovalDecisionBody,
  currentCallApproval,
  receiveCallApproval,
} from "../../callApproval";
import { type CallAttention, callRevision } from "./attentionRequests";

/** Match the presented-set contract of callApproval.ts, but distinguish an
 * expired/stale prompt (409) from a confirmed answer. A retirement alone is
 * not evidence on which to trigger jump-and-return or send a course change. */
export async function answerPresentedCall(
  request: CallAttention,
  decision: CallApprovalDecision,
): Promise<boolean> {
  const sessionId = request.owner.sessionId;
  const response = await apiFetchStatus(`/api/sessions/${encodeURIComponent(sessionId)}/calls/approval`, {
    expectedStatuses: [409],
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(callApprovalDecisionBody(decision, request.approval)),
  });
  if (!response.ok && response.status !== 409)
    throw new Error(`Could not answer the call request (${response.status})`);
  const current = currentCallApproval(sessionId);
  if (current && callRevision(current) === callRevision(request.approval))
    receiveCallApproval(sessionId, null);
  return response.ok;
}
