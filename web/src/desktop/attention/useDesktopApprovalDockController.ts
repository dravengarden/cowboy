import { useLayoutEffect, useMemo } from "react";
import { claimApprovalDock } from "../../approvalDockStore";
import type { PendingPermission } from "../../derive";
import type { PaneSlotId } from "../stage/tilingStore";
import { attentionOwner, permissionAttention } from "./attentionRequests";
import type { DesktopAttentionController } from "./useDesktopAttentionController";
import { useAttentionSources } from "./useAttentionSources";
import { useAttentionAnswers } from "./useAttentionAnswers";

export function useClaimApprovalDock(sessionId: string, owns: boolean): void {
  // The shared Composer uses this existing claim to suppress its compatibility
  // overlay. The Mobile app does not mount a Desktop dock or claim.
  useLayoutEffect(() => (owns ? claimApprovalDock(sessionId) : undefined), [owns, sessionId]);
}

export function useStageApprovalDock(
  attention: DesktopAttentionController,
  sessionId: string,
  paneId: PaneSlotId | null,
) {
  const dock = attention.partition.docks.get(sessionId);
  const owns = !!dock && dock.paneId === paneId;
  useClaimApprovalDock(sessionId, owns);
  const request = owns
    ? (dock.requests.find((row) => row.key === attention.partition.target?.key) ?? dock.requests[0])
    : undefined;
  return {
    request,
    position:
      owns && request
        ? dock.requests
            .slice(0, dock.requests.indexOf(request))
            .reduce((total, row) => total + row.count, 1)
        : 1,
    waiting: owns ? dock.requests.reduce((total, item) => total + item.count, 0) : 0,
    commandsActive: request !== undefined && request.key === attention.partition.target?.key,
  };
}

export function useLegacyApprovalDock(sessionId: string) {
  useClaimApprovalDock(sessionId, true);
  const visible = useMemo(() => [sessionId], [sessionId]);
  const requests = useAttentionSources(visible, sessionId);
  const answers = useAttentionAnswers({ requests });
  return {
    request: requests[0],
    waiting: requests.reduce((total, item) => total + item.count, 0),
    answers,
  };
}

/** Existing isolated callers already supply the precise permission. */
export function useStandalonePermissionDock(sessionId: string, item: PendingPermission) {
  const request = useMemo(
    () => permissionAttention(attentionOwner(sessionId), item),
    [sessionId, item],
  );
  const requests = useMemo(() => [request], [request]);
  const answers = useAttentionAnswers({ requests, standalone: true });
  return { request, answers };
}
