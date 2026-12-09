import { currentSessions } from "../store";
import { qAdd } from "../store/queueRecovery";
import { requireCurrentAgentContext } from "../sessionContext";
import { sessionActionSnapshot } from "../sessionActionWait";
import { writableSession } from "../desktop/tiling/stageModel";
import { sameReviewSnapshot } from "../desktop/docReview/reviewSnapshot";
import type { PinnedDocDetail } from "../api/pinnedDocsApi";
import { docPath, reviewSnapshotOf } from "./model";

/** A successful reload must still describe the exact reviewed content.
 * Compare before queue admission, and never substitute the currently
 * focused session or route through a staged context handoff. */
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

export async function queuePinnedApproval(sessionId: string, prompt: string, operationId: string) {
  if (!prompt.trim() || sessionActionSnapshot())
    throw new Error("Finish the pending session action before sending.");
  await requireCurrentAgentContext(sessionId);
  if (!writableSession(currentSessions().find((session) => session.id === sessionId)))
    throw new Error("Originating session is no longer writable.");
  await qAdd("queue", sessionId, prompt, [], { cmid: operationId });
}
