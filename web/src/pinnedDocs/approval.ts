import { currentSessions } from "../store";
import { qAdd } from "../store/queueRecovery";
import { requireCurrentAgentContext } from "../sessionContext";
import { sessionActionSnapshot } from "../sessionActionWait";
import { writableSession } from "../desktop/tiling/stageModel";
import { sameReviewSnapshot } from "../desktop/docReview/reviewSnapshot";
import { resolveApprovalTarget } from "../desktop/docReview/useReviewTarget";
import type { PinnedDocDetail } from "../api/pinnedDocsApi";
import { docPath, reviewSnapshotOf } from "./model";

/** A successful reload must still describe the exact reviewed content and keep
 * the same authoritative approval target. Compare before queue admission, and
 * never substitute the currently focused session or route through a staged
 * context handoff. */
export function approvalRefreshMatches(before: PinnedDocDetail, after: PinnedDocDetail) {
  return (
    before.doc.id === after.doc.id &&
    before.doc.session_id !== null &&
    before.doc.session_id === after.doc.session_id &&
    after.doc.trashed_at_ms == null &&
    after.state === "live" &&
    !after.disk_changed &&
    !after.snapshot_truncated &&
    docPath(before.doc) === docPath(after.doc) &&
    sameReviewSnapshot(reviewSnapshotOf(before), reviewSnapshotOf(after))
  );
}

/** Resolve and validate the authoritative approval target (Planner for
 * delegated/managed children; originating session for standalone docs) and
 * enqueue the confirmed prompt on that target — never writing directly into a
 * delegated child session. */
export async function queuePinnedApproval(
  sourceSessionId: string,
  prompt: string,
  operationId: string,
  options: {
    serverTargetId?: string | null;
    serverReason?: string | null;
    delegated?: boolean;
  } = {},
): Promise<{ targetSessionId: string; delegated: boolean }> {
  if (!prompt.trim() || sessionActionSnapshot())
    throw new Error("Finish the pending session action before sending.");
  const resolved = resolveApprovalTarget(sourceSessionId, currentSessions(), options);
  if (!resolved.targetId)
    throw new Error(
      resolved.blockedReason ??
        (resolved.delegated ? "Planner unavailable." : "Originating session is no longer writable."),
    );
  const targetId = resolved.targetId;
  await requireCurrentAgentContext(targetId);
  const live = resolveApprovalTarget(sourceSessionId, currentSessions(), options);
  if (live.targetId !== targetId || !writableSession(live.targetSession))
    throw new Error(
      live.blockedReason ??
        (live.delegated ? "Planner is no longer writable." : "Originating session is no longer writable."),
    );
  await qAdd("queue", targetId, prompt, [], { cmid: operationId });
  return { targetSessionId: targetId, delegated: live.delegated };
}
