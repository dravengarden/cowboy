import { useContext, useState } from "react";
import type { Status } from "./protocol";
import { ComposerRecovery, PutBackButton } from "./PutBackButton";
import { submitPrompt, useRecoverableLiveWorker } from "./useSessionMetaStore";
import { TURN_CONTINUATION_PROMPT } from "./turnRecovery";

export function SessionStatusBar({
  sessionId,
  status,
  desktop = false,
  crashDetail,
  crashKey,
}: {
  sessionId: string;
  status: Status;
  desktop?: boolean;
  crashDetail: string | null;
  /** The live crash's row: Back to Prompt restores what was sent before it. */
  crashKey: string | null;
}): React.JSX.Element | null {
  const recoveryEnabled = useContext(ComposerRecovery);
  const recoverableLiveWorker = useRecoverableLiveWorker(sessionId);
  const [continuing, setContinuing] = useState(false);

  return (
    <SessionStatusBarView
      status={status}
      desktop={desktop}
      crashDetail={crashDetail}
      crashKey={crashKey}
      recoverableLiveWorker={recoverableLiveWorker}
      recoveryEnabled={recoveryEnabled}
      continuing={continuing}
      onContinue={(): void => {
        setContinuing(true);
        void submitPrompt(sessionId, TURN_CONTINUATION_PROMPT).finally(() => setContinuing(false));
      }}
      putBackAction={
        crashKey !== null ? (
          <PutBackButton sessionId={sessionId} failureKey={crashKey} primary />
        ) : null
      }
    />
  );
}

import { SessionStatusBarView } from "./SessionStatusBarView";
export { SessionStatusBarView, type SessionStatusBarViewProps } from "./SessionStatusBarView";
