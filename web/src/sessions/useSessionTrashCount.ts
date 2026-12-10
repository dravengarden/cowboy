import { useMemo } from "react";
import { useStoreSelector } from "../store";
import { sidebarDescendantCount } from "./sessionChildGroups";

/** Only the open confirmation subscribes to the subtree's current membership. */
export function useSessionTrashCount(sessionId: string): number {
  const sessions = useStoreSelector((state) => state.sessions);
  const folders = useStoreSelector((state) => state.sessionFolders);
  return useMemo(() => sidebarDescendantCount(sessionId, sessions, folders), [sessionId, sessions, folders]);
}
