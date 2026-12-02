import { useEffect, useState } from "react";
import { PREFERENCES_CHANGED } from "./aboutPreferences";
import {
  CONTEXT_CHANGED,
  contextConfigured,
  type SessionContext,
  useSessionContext,
} from "./sessionContext";
import { type SessionLinkRow, sessionLinks } from "./sessionLinks";
import { trashItems, useStoreSelector } from "./store";

/** Context for one session, read only after the Service announced it. */
export function useAnnouncedSessionContext(
  sessionId: string,
  linked = false,
): SessionContext | undefined {
  const [known, setKnown] = useState(() => contextConfigured(sessionId));
  useEffect(() => {
    setKnown(contextConfigured(sessionId));
    const check = () => setKnown(contextConfigured(sessionId));
    window.addEventListener(CONTEXT_CHANGED, check);
    window.addEventListener(PREFERENCES_CHANGED, check);
    return () => {
      window.removeEventListener(CONTEXT_CHANGED, check);
      window.removeEventListener(PREFERENCES_CHANGED, check);
    };
  }, [sessionId]);
  return useSessionContext(sessionId, known || linked, false).data;
}

export function useSessionCueStoreState(sessionId: string) {
  const session = useStoreSelector((state) =>
    state.sessions.find((entry) => entry.id === sessionId),
  );
  const machines = useStoreSelector((state) => state.machines);
  return { session, machines };
}

export function useSessionEntry(sessionId: string) {
  return useStoreSelector((state) => state.sessions.find((entry) => entry.id === sessionId));
}

export function useSessionOrTrashedEntry(sessionId: string) {
  const session = useStoreSelector((state) =>
    state.sessions.find((entry) => entry.id === sessionId),
  );
  const trashedSession = useStoreSelector((state) =>
    state.trashedSessions.find((entry) => entry.id === sessionId),
  );
  return { session, trashedSession };
}

/** Announcements are per tab; after a reload the synced marks say to read. */
export function useSessionLinks(sessionId: string): SessionLinkRow[] {
  const session = useStoreSelector((state) =>
    state.sessions.find((entry) => entry.id === sessionId),
  );
  const context = useAnnouncedSessionContext(
    sessionId,
    session?.continued_from !== undefined || session?.forked_from !== undefined,
  );
  const sessions = useStoreSelector((state) => state.sessions);
  const trashed = useStoreSelector((state) => state.trashedSessions);
  return sessionLinks(session, context?.links, sessions, trashed);
}

export async function trashSingleSession(sessionId: string): Promise<void> {
  await trashItems({ sessions: [sessionId], folders: [] });
}
