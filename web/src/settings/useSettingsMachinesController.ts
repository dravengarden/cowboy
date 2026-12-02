import { useCallback, useEffect, useRef, useState } from "react";
import {
  reconcileMachineComponentRaw,
  refreshMachineInventoryRaw,
  revokeMachineRaw,
  updateMachineNpmComponentRaw,
} from "../api/machineApi";
import { useConfirmEnter } from "../Kbd";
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
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [componentErrors, setComponentErrors] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<MachineChoice | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deletingLastMachine =
    deleteTarget !== null && machines.length === 1 && machines[0]?.id === deleteTarget.id;
  const [updateConfirmation, setUpdateConfirmation] = useState<{
    machineId: string;
    components: readonly MachineChoice["components"][number][];
    action: "npm" | "reconcile-one";
  } | null>(null);
  const refreshMachine = useCallback(
    async (machineId: string): Promise<void> => {
      const response = await refreshMachineInventoryRaw(machineId);
      if (!response.ok)
        throw new Error((await response.text()) || "Could not refresh Machine inventory");
      showCommandFeedback(machineId, true);
    },
    [showCommandFeedback],
  );
  const updateOne = (machineId: string, component: MachineChoice["components"][number]): void => {
    const key = `${machineId}:component:${component.id.kind}:${component.id.slot ?? ""}`;
    setBusy((current) => ({ ...current, [key]: true }));
    setComponentErrors((current) => ({ ...current, [key]: "" }));
    void (async () => {
      try {
        const response = await reconcileMachineComponentRaw(
          machineId,
          component.id.kind,
          component.id.slot ?? "",
        );
        if (!response.ok) throw new Error((await response.text()) || "Could not update component");
        showCommandFeedback(machineId, true);
      } catch (error) {
        showCommandFeedback(machineId, false);
        setComponentErrors((current) => ({
          ...current,
          [key]: error instanceof Error ? error.message : "Update failed",
        }));
      } finally {
        setBusy((current) => ({ ...current, [key]: false }));
      }
    })();
  };
  const updateNpm = (machineId: string, component: MachineChoice["components"][number]): void => {
    const key = `${machineId}:npm:${component.id.kind}:${component.id.slot ?? ""}`;
    setBusy((current) => ({ ...current, [key]: true }));
    setComponentErrors((current) => ({ ...current, [key]: "" }));
    void (async () => {
      try {
        const response = await updateMachineNpmComponentRaw(
          machineId,
          component.id.kind,
          component.id.slot ?? "",
        );
        if (!response.ok) throw new Error((await response.text()) || "Could not start update");
        showCommandFeedback(machineId, true);
      } catch (error) {
        showCommandFeedback(machineId, false);
        setComponentErrors((current) => ({
          ...current,
          [key]: error instanceof Error ? error.message : "Update failed",
        }));
      } finally {
        setBusy((current) => ({ ...current, [key]: false }));
      }
    })();
  };
  const requestNpmUpdate = (
    machineId: string,
    component: MachineChoice["components"][number],
  ): void => {
    if (component.active_leases > 0) {
      setUpdateConfirmation({ machineId, components: [component], action: "npm" });
      return;
    }
    updateNpm(machineId, component);
  };
  const requestReconcileOne = (
    machineId: string,
    component: MachineChoice["components"][number],
  ): void => {
    if (component.active_leases > 0) {
      setUpdateConfirmation({ machineId, components: [component], action: "reconcile-one" });
      return;
    }
    updateOne(machineId, component);
  };
  const confirmMachineUpdate = (): void => {
    const pending = updateConfirmation;
    if (!pending) return;
    setUpdateConfirmation(null);
    const component = pending.components[0];
    if (pending.action === "npm" && component) updateNpm(pending.machineId, component);
    else if (pending.action === "reconcile-one" && component)
      updateOne(pending.machineId, component);
  };
  const deleteMachine = (): void => {
    if (!deleteTarget || deleting) return;
    const machineId = deleteTarget.id;
    setDeleting(true);
    setDeleteError("");
    void revokeMachineRaw(machineId)
      .then(async (response) => {
        if (!response.ok) throw new Error((await response.text()) || "Could not delete Machine");
        setDeleteTarget(null);
      })
      .catch((error: unknown) => {
        setDeleteError(error instanceof Error ? error.message : "Could not delete Machine");
      })
      .finally(() => setDeleting(false));
  };
  useConfirmEnter(updateConfirmation !== null, confirmMachineUpdate);

  return {
    machines,
    commandFeedback,
    expanded,
    setExpanded,
    busy,
    componentErrors,
    deleteTarget,
    setDeleteTarget,
    deleteError,
    setDeleteError,
    deleting,
    deletingLastMachine,
    updateConfirmation,
    setUpdateConfirmation,
    refreshMachine,
    requestNpmUpdate,
    requestReconcileOne,
    confirmMachineUpdate,
    deleteMachine,
  };
}
