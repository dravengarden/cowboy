import {
  loadUsageSnapshot,
  renameSession,
  requestUsageRefresh,
  setPaused,
  useStoreSelector,
} from "../store";

export function useComposerSheetMachines() {
  return useStoreSelector((snapshot) => snapshot.machines);
}

export function useComposerSheetUsageSnapshot() {
  return useStoreSelector((state) => state.usage);
}

export { loadUsageSnapshot, renameSession, requestUsageRefresh, setPaused };
