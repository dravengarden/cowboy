import { sameComposerSheetSession } from "../composerSessionSlice";
import { composerTimelineSlice, sameComposerTimelineSlice } from "../composerTimelineSlice";
import type { ConfigOption } from "../protocol";
import {
  cancelTurn,
  resetSession,
  send,
  setSessionConfigOptions,
  submitPrompt,
  unscheduleDraft,
  useStoreSelector,
} from "../store";

const EMPTY_CONFIG_OPTIONS: ConfigOption[] = [];

export function useComposerSessionStoreSlice(sessionId: string) {
  const configOptions = useStoreSelector(
    (snapshot) => snapshot.configOptions.get(sessionId) ?? EMPTY_CONFIG_OPTIONS,
  );
  const session = useStoreSelector(
    (snapshot) => snapshot.sessions.find((candidate) => candidate.id === sessionId),
    sameComposerSheetSession,
  );
  const timelineState = useStoreSelector(
    (snapshot) => composerTimelineSlice(snapshot.timelines.get(sessionId)),
    sameComposerTimelineSlice,
  );
  return { configOptions, session, timelineState };
}

export { cancelTurn, resetSession, send, setSessionConfigOptions, submitPrompt, unscheduleDraft };

export { pauseQueueConfirmed } from "../store";
