import type { SessionFoldersValue } from "../sessionFolders";
import { useStoreSelector } from "../store";
import { draftRepository, useDraftLibrary } from "./store";

export { draftRepository, useDraftLibrary };

export function useWorkspaceDraftFolders(): SessionFoldersValue {
  return useStoreSelector((snapshot) => snapshot.sessionFolders);
}
