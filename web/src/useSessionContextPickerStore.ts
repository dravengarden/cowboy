import { useStoreSelector } from "./store";

export function useSessionContextPickerSessions() {
  const sessions = useStoreSelector((state) => state.sessions);
  const trashed = useStoreSelector((state) => state.trashedSessions);
  return { sessions, trashed };
}

export function useSessionContextPickerWorkspace() {
  const sessions = useStoreSelector((state) => state.sessions);
  const folders = useStoreSelector((state) => state.sessionFolders);
  const order = useStoreSelector((state) => state.workspaceOrder);
  return { sessions, folders, order };
}
