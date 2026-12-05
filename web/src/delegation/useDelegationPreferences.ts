// Layer 2: the owner's "New planning sessions prefer Sol" default
// (preferences scope `delegation`). Settings edits it; the create form reads
// it to preselect its toggle. Writes bind the dataset the editor read and
// keep one operation id until that intent settles, so a retry after an
// uncertain outcome replays its receipt instead of writing twice.

import { useCallback, useEffect, useRef, useState } from "react";
import { PREFERENCES_CHANGED } from "../aboutPreferences";
import { productSessionSignal } from "../productSessionEnd";
import { productSyncPrincipal } from "../productSyncIdentity";
import { newUuid } from "../uuid";
import {
  type DelegationPreferences,
  readDelegationPreferences,
  writeDelegationPreferences,
} from "./solDelegationApi";

export interface DelegationPreferencesController {
  /** undefined while loading; null when it could not be read. */
  preferSol: boolean | null | undefined;
  saving: boolean;
  error: string | null;
  setPreferSol: (value: boolean) => void;
  reload: () => void;
}

export function useDelegationPreferences(active = true): DelegationPreferencesController {
  const [data, setData] = useState<DelegationPreferences | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const pending = useRef<{ operation: string; value: boolean } | null>(null);
  const writing = useRef(false);
  const load = useCallback(async (): Promise<void> => {
    try {
      const next = await readDelegationPreferences(productSessionSignal());
      const principal = productSyncPrincipal();
      if (principal !== undefined && next.userId !== principal) {
        throw new Error("Account changed. Reload before editing this setting.");
      }
      setData((old) => (old && old.revision > next.revision ? old : next));
      setLoadError(null);
    } catch (cause) {
      if (productSessionSignal().aborted) return;
      setData((old) => old ?? null);
      setLoadError(cause instanceof Error ? cause.message : "Could not load the delegation default.");
    }
  }, []);
  useEffect(() => {
    if (!active) return undefined;
    void load();
    const changed = (event: Event): void => {
      const scopes = (event as CustomEvent<Record<string, number> | undefined>).detail;
      const revision = scopes?.delegation;
      if (scopes && (revision === undefined || revision <= (dataRef.current?.revision ?? -1))) {
        return;
      }
      void load();
    };
    globalThis.addEventListener(PREFERENCES_CHANGED, changed);
    return () => globalThis.removeEventListener(PREFERENCES_CHANGED, changed);
  }, [active, load]);
  const setPreferSol = useCallback(
    (value: boolean): void => {
      const current = dataRef.current;
      if (!current || writing.current || current.preferSol === value) return;
      // After an uncertain outcome the same choice replays the same operation.
      const intent = pending.current?.value === value
        ? pending.current
        : { operation: newUuid(), value };
      pending.current = intent;
      writing.current = true;
      setSaving(true);
      setError(null);
      setData({ ...current, preferSol: value });
      void writeDelegationPreferences({
        datasetId: current.datasetId,
        operation: intent.operation,
        expectedRevision: current.revision,
        preferSol: value,
        signal: productSessionSignal(),
      })
        .then((result) => {
          pending.current = null;
          if (result.kind === "saved") {
            setData((old) => (old ? { ...old, revision: result.revision, preferSol: result.preferSol } : old));
            return;
          }
          if (result.kind === "conflict") {
            setData((old) => (old ? { ...old, revision: result.revision, preferSol: result.preferSol } : old));
            setError(
              result.preferSol === value
                ? null
                : "Changed on another device. Showing the current default; choose again to replace it.",
            );
            return;
          }
          setData(current);
          setError("Account changed. Reload before editing this setting.");
        })
        .catch((cause: unknown) => {
          // Uncertain outcome: keep the operation for an identical retry.
          setData(current);
          setError(
            `${cause instanceof Error ? cause.message : "Could not save the delegation default."} Choose again to retry.`,
          );
        })
        .finally(() => {
          writing.current = false;
          setSaving(false);
        });
    },
    [],
  );
  const reload = useCallback((): void => {
    void load();
  }, [load]);
  return {
    preferSol: data === undefined ? undefined : (data?.preferSol ?? null),
    saving,
    error: error ?? loadError,
    setPreferSol,
    reload,
  };
}
