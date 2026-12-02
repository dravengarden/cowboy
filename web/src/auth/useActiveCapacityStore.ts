import { useStoreSelector } from "../store";

export function usePushedActiveCapacity() {
  return useStoreSelector((state) => state.activeCapacity);
}
