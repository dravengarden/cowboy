import type { MachineSummary, SessionMeta } from "../../protocol";
import { mutateMobileReview, notify, useStoreSelector } from "../../store";

export { mutateMobileReview, notify };

export function useReviewSessions(): readonly SessionMeta[] {
  return useStoreSelector((snapshot) => snapshot.sessions);
}

export function useReviewMachines(): readonly MachineSummary[] {
  return useStoreSelector((snapshot) => snapshot.machines);
}

export function useIsLocalReviewMachine(machineId: string | undefined): boolean {
  return useStoreSelector((snapshot) =>
    snapshot.machines.some((machine) => machine.local && machine.id === machineId),
  );
}
