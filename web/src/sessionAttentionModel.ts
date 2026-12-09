import type { SessionMeta } from "./protocol";

function ownAttentionLabel(session: SessionMeta, call: boolean): string | null {
  if ((session.attention?.other ?? 0) > 0) return "Action needed";
  const approvals = (session.attention?.approvals ?? 0) + (call ? 1 : 0);
  const questions = session.attention?.questions ?? 0;
  if (approvals > 0 && questions > 0) return "Approval & answer needed";
  if (questions > 0) return "Answer needed";
  return approvals > 0 ? "Approval needed" : null;
}

/** `inputs`: pending owner inputs of the session's delegated executors
 *  (`SessionAwaiting.inputs`), answered from this session (design D11.3). */
export function sessionAttentionLabel(
  session: SessionMeta,
  call = false,
  inputs = 0,
): string | null {
  if (session.trashed_at_ms !== undefined || session.closing || session.startup_failed) return null;
  const own = ownAttentionLabel(session, call);
  if (inputs <= 0) return own;
  if (own) return `${own} · ${String(inputs)} sub-task input${inputs === 1 ? "" : "s"}`;
  return inputs === 1 ? "Sub-task input needed" : `${String(inputs)} sub-task inputs needed`;
}

/** Open watches already count some folded child inputs in awaiting.inputs.
 * Use the larger count rather than adding the same outstanding inputs twice.
 * When watch coverage is known, supply the exact overlap. */
export function foldedPendingAttention(
  session: SessionMeta,
  children: readonly SessionMeta[],
  callApprovalSessionIds: ReadonlySet<string>,
  overlap?: number,
): number {
  const folded = children.reduce((count, child) => child.startup_failed ? count : count +
    (child.attention?.approvals ?? 0) + (child.attention?.questions ?? 0) +
    (child.attention?.other ?? 0) + Number(callApprovalSessionIds.has(child.id)), 0);
  const watched = session.awaiting?.inputs ?? 0;
  return watched + folded - Math.min(watched, folded, overlap ?? Infinity);
}
