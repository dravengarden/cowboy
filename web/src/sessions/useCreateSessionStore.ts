import type { SessionMeta } from "../protocol";
import {
  createSessionFolder,
  markSessionHydrated,
  renameSession,
  setSessionFolderDefaults,
  useStoreSelector,
} from "../store";

const NO_SESSIONS: SessionMeta[] = [];

export function useCreateSessionStoreState(open: boolean) {
  const machines = useStoreSelector((snapshot) => snapshot.machines);
  const sessionDirectories = useStoreSelector((snapshot) => snapshot.sessionFolders);
  const allSessions = useStoreSelector((snapshot) => (open ? snapshot.sessions : NO_SESSIONS));
  const sessionCount = useStoreSelector((snapshot) => snapshot.sessions.length);
  return { machines, sessionDirectories, allSessions, sessionCount };
}

export { createSessionFolder, markSessionHydrated, renameSession, setSessionFolderDefaults };

export { bindSessionFolderProject, renameSessionFolder } from "../store";
