import { useContext, useState } from "react";
import type { Status } from "./protocol";
import { ComposerRecovery, PutBackButton } from "./PutBackButton";
import { submitPrompt, useStoreSelector } from "./store";
import { TURN_CONTINUATION_PROMPT } from "./turnRecovery";

export function SessionStatusBar({
  sessionId,
  status,
  crashDetail,
  crashKey,
}: {
  sessionId: string;
  status: Status;
  crashDetail: string | null;
  /** The live crash's row: Back to Prompt restores what was sent before it. */
  crashKey: string | null;
}): React.JSX.Element | null {
  const recoveryEnabled = useContext(ComposerRecovery);
  const recoverableLiveWorker = useStoreSelector(
    (snapshot) =>
      snapshot.connected &&
      snapshot.sessionsSource === "live" &&
      snapshot.sessions.find((candidate) => candidate.id === sessionId)?.recoverable_live_worker ===
        true,
  );
  const [continuing, setContinuing] = useState(false);

  return (
    <SessionStatusBarView
      status={status}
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
