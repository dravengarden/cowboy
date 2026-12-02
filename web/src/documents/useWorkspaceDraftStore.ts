import type { SessionMeta } from "../protocol";
import type { SessionFoldersValue } from "../sessionFolders";
import { useStoreSelector } from "../store";
import { draftRepository, useDraftLibrary } from "./store";

export { draftRepository, useDraftLibrary };

export function useWorkspaceDraftSessions(): readonly SessionMeta[] {
  return useStoreSelector((snapshot) => snapshot.sessions);
}

export function useWorkspaceDraftFolders(): SessionFoldersValue {
  return useStoreSelector((snapshot) => snapshot.sessionFolders);
}

export function useWorkspaceDraftOrder(): readonly string[] {
  return useStoreSelector((snapshot) => snapshot.workspaceOrder);
}
