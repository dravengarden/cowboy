import type { SessionActionOwner } from "./sessionActionWait";
import { notify, trashItems, useStoreSelector } from "./store";

export function useDirectorySessionsStore() {
  const tree = useStoreSelector((state) => state.sessionFolders);
  const sessions = useStoreSelector((state) => state.sessions);
  const deleting = useStoreSelector((state) => state.deletingSessionIds);
  const removeSession = (sessionId: string, owner?: SessionActionOwner) => trashItems({ sessions: [sessionId] }, owner);
  const notifyBackgroundFailure = (count: number) =>
    notify(`${count} sessions could not move to Trash. Check Sessions and retry.`);
  return { tree, sessions, deleting, removeSession, notifyBackgroundFailure };
}
