import { useRef, useState } from "react";
import { notify } from "../../store";
import { newCmid } from "../../store/types";
import { desktopCompositionActive } from "../commands/keyIntent";
import type { ReadingMode } from "./annotations";
import type { DocReviewProps } from "./DesktopDocReview";
import {
  approvalDisabledReason,
  approvalPrompt,
  reviewStatus,
  quickApprovalMatches,
  type QuickApprovalIntent,
  type ReviewSnapshot,
} from "./reviewSnapshot";
import type { useReviewTarget } from "./useReviewTarget";

interface ApprovalInput {
  props: DocReviewProps;
  reviewed: ReviewSnapshot;
  stale: boolean;
  target: ReturnType<typeof useReviewTarget>;
  mode: ReadingMode;
  translationsVerified: boolean;
  commenting: boolean;
}

export function useReviewApproval(input: ApprovalInput) {
  const { props, reviewed, stale, target, mode, translationsVerified, commenting } = input;
  const [quickApproval, setQuickApproval] = useState<QuickApprovalIntent | null>(null);
  const pending = useRef<QuickApprovalIntent | null>(null);
  const guard = () =>
    props.approvalBlockedReason ?? (props.refreshPending ? "Refreshing document" : undefined) ?? approvalDisabledReason({
      path: props.docPath,
      snapshot: reviewed,
      currentStatus: reviewStatus(props),
      stale,
      ...(props.error ? { error: props.error } : {}),
      mode,
      translationsVerified,
    });
  const targetReason = target.approvalBlockedReason ?? "Originating session is not writable";
  const reason = guard() ?? (target.approvalTarget ? undefined : targetReason);
  const canApprove = !reason && !commenting && !quickApproval;
  const supportsQuickApprove = Boolean(props.onQuickApprove);
  const canQuickApprove = canApprove && supportsQuickApprove;
  const sourceSessionId = props.sessionId ?? undefined;

  function liveReason(): string | undefined {
    return props.approvalGuardNow?.() ?? guard() ?? (target.approvalWritableNow() ? undefined : targetReason);
  }
  function approve() {
    if (!canApprove || pending.current || desktopCompositionActive()) return;
    const disabled = liveReason();
    if (disabled) {
      notify(disabled, "warning");
      return;
    }
    target.stageApproval(approvalPrompt(props.docPath, reviewed, mode));
  }
  function openQuickApproval() {
    if (!canQuickApprove || !target.approvalTarget || pending.current || desktopCompositionActive())
      return;
    const disabled = liveReason();
    if (disabled) {
      notify(disabled, "warning");
      return;
    }
    const intent: QuickApprovalIntent = {
      sessionId: target.approvalTarget,
      ...(sourceSessionId ? { sourceSessionId } : {}),
      ...(reviewed.provenance?.sha ? { sourceHead: reviewed.provenance.sha } : {}),
      ...(reviewed.docId ? { docId: reviewed.docId } : {}),
      delegated: Boolean(reviewed.delegated || target.approvalDelegated),
      path: props.docPath,
      snapshot: reviewed,
      prompt: approvalPrompt(props.docPath, reviewed, mode),
      operationId: newCmid(),
    };
    pending.current = intent;
    setQuickApproval(intent);
  }
  function cancelQuickApproval() {
    pending.current = null;
    setQuickApproval(null);
  }
  async function confirmQuickApproval() {
    const intent = pending.current;
    if (!intent || desktopCompositionActive()) return;
    // A fresh approval guard at confirm time is mandatory, including when a
    // poll changed the status without replacing the displayed bytes.
    const disabled = liveReason();
    const matches = quickApprovalMatches(
      intent,
      target.approvalTarget,
      props.docPath,
      reviewed,
      mode,
      sourceSessionId,
    );
    cancelQuickApproval(); // consume once, before any callback/await
    if (disabled || !matches || commenting || !props.onQuickApprove) {
      notify(
        `Approval not sent: ${disabled ?? "The reviewed document or approval target changed"}.`,
        "warning",
      );
      return;
    }
    // Host-owned queue admission; this path never reads or writes composer
    // drafts. The operation ID belongs to this confirmed intent alone.
    try {
      await props.onQuickApprove(intent.prompt, intent.operationId);
    } catch (error) {
      notify(`Could not confirm the approval was queued: ${String(error)}`, "warning");
    }
  }
  return {
    reason,
    canApprove,
    supportsQuickApprove,
    canQuickApprove,
    approve,
    quickApproval,
    openQuickApproval,
    cancelQuickApproval,
    confirmQuickApproval,
  };
}
