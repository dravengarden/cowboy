import { useStoreSelector } from "../store";

export function useMachineBrowserMachines() {
  return useStoreSelector((state) => state.machines);
}
