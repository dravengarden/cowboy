import { isContextClear } from "../../contextBoundaries";
import { permissionWaiterGone } from "../../deriveTailSelectors";
import { ELICITATION_ACCEPT } from "../../elicitation";
import type { Envelope } from "../../protocol";
import type { PermissionAttention } from "./attentionRequests";

export type PermissionReceipt = "confirmed" | "obsolete" | "unconfirmed";

/** An accepted form's values (including secrets) are deliberately redacted
 * in the worker echo. Correlate only the outcome, not the form contents. */
export function permissionOutcome(request: PermissionAttention, optionId: string): string {
  return request.item.elicitation && optionId.startsWith(`${ELICITATION_ACCEPT}:`)
    ? ELICITATION_ACCEPT
    : optionId;
}

/** A disappearance/timeout/turn end is NOT an answer receipt. A subsequent
 * request reusing the same id fences the older incarnation. */
export function permissionReceipt(
  request: PermissionAttention,
  optionId: string,
  timeline: readonly Envelope[] | undefined,
  afterSeq = request.item.seq,
): PermissionReceipt {
  for (const row of timeline ?? []) {
    if (row.session_id !== request.owner.sessionId || row.seq <= afterSeq) continue;
    if (row.kind === "update" && isContextClear(row.update.sessionUpdate)) return "obsolete";
    if (row.kind === "turn_end" && !request.item.subagent) return "obsolete";
    if (row.kind === "lifecycle" && permissionWaiterGone(row.status)) return "obsolete";
    if (row.kind === "permission_request" && row.request_id === request.item.requestId)
      return "obsolete";
    if (row.kind === "permission_resolved" && row.request_id === request.item.requestId)
      return row.option_id === permissionOutcome(request, optionId) ? "confirmed" : "obsolete";
  }
  return "unconfirmed";
}
