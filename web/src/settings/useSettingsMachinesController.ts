import { apiFetchText } from "../api/httpClient";
import { useCallback, useEffect, useRef, useState } from "react";
import { refreshMachineInventoryRaw, revokeMachineRaw } from "../api/machineApi";
import { machineCommandResultPresentation } from "../machineCommandResult";
import { useStoreSelector } from "../store";
import type { MachineChoice } from "./DesktopSettingsPrimitives";

function useMachineCommandFeedback() {
  const [commandFeedback, setCommandFeedback] = useState<
    Record<string, ReturnType<typeof machineCommandResultPresentation>>
  >({});
  const commandFeedbackTimers = useRef<Record<string, number>>({});
  const showCommandFeedback = useCallback((machineId: string, accepted: boolean): void => {
    setCommandFeedback((current) => ({
      ...current,
      [machineId]: machineCommandResultPresentation(accepted),
    }));
    const previous = commandFeedbackTimers.current[machineId];
    if (previous !== undefined) globalThis.clearTimeout(previous);
    commandFeedbackTimers.current[machineId] = globalThis.setTimeout(() => {
      setCommandFeedback((current) => {
        const next = { ...current };
        delete next[machineId];
        return next;
      });
      delete commandFeedbackTimers.current[machineId];
    }, 4_500);
  }, []);
  useEffect(
    () => () => {
      for (const timer of Object.values(commandFeedbackTimers.current)) {
        globalThis.clearTimeout(timer);
      }
    },
    [],
  );
  return { commandFeedback, showCommandFeedback };
}

export function useSettingsMachinesController() {
  const machines = useStoreSelector((snapshot) => snapshot.machines);
  const { commandFeedback, showCommandFeedback } = useMachineCommandFeedback();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<MachineChoice | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deletingLastMachine =
    deleteTarget !== null && machines.length === 1 && machines[0]?.id === deleteTarget.id;
  const refreshMachine = useCallback(
    async (machineId: string): Promise<void> => {
      const response = await refreshMachineInventoryRaw(machineId);
      if (!response.ok)
        throw new Error((await apiFetchText(response)) || "Could not refresh Machine inventory");
      showCommandFeedback(machineId, true);
    },
    [showCommandFeedback],
  );
  const deleteMachine = (): void => {
    if (!deleteTarget || deleting) return;
    const machineId = deleteTarget.id;
    setDeleting(true);
    setDeleteError("");
    void revokeMachineRaw(machineId)
      .then(async (response) => {
        if (!response.ok) throw new Error((await apiFetchText(response)) || "Could not delete Machine");
        setDeleteTarget(null);
      })
      .catch((error: unknown) => {
        setDeleteError(error instanceof Error ? error.message : "Could not delete Machine");
      })
      .finally(() => setDeleting(false));
  };

  return {
    machines,
    commandFeedback,
    expanded,
    setExpanded,
    deleteTarget,
    setDeleteTarget,
    deleteError,
    setDeleteError,
    deleting,
    deletingLastMachine,
    refreshMachine,
    deleteMachine,
  };
}
