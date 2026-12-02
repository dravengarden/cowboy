import type { QueuedMessage } from "../store/types";
import {
  activateDraft,
  discardQueued,
  retryQueued,
  returnFailedQueued,
  useConnected,
} from "./usePendingRowStore";
import { OptimisticDraftRowView, uploadPulse } from "./OptimisticDraftRowView";

export { OptimisticDraftRowView, uploadPulse };

export function OptimisticDraftRow({
  sessionId,
  kind,
  message,
}: {
  sessionId: string;
  kind: "draft" | "queued";
  message: QueuedMessage;
}): React.JSX.Element {
  const connected = useConnected();
  return (
    <OptimisticDraftRowView
      sessionId={sessionId}
      kind={kind}
      message={message}
      connected={connected}
      onRetry={(sid, cmid) => retryQueued(sid, cmid)}
      onReturnFailed={(sid, cmid) => {
        void returnFailedQueued(sid, cmid).catch(() => undefined);
      }}
      onDiscard={(sid, cmid) => {
        void discardQueued(sid, cmid).catch(() => undefined);
      }}
      onActivateDraft={(sid, id) => {
        void activateDraft(sid, id);
      }}
    />
  );
}
