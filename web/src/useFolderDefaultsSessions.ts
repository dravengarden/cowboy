import { useStoreSelector } from "./store";

export function useFolderDefaultsSessions() {
  return useStoreSelector((state) => state.sessions);
}
