import { useRef, useState } from "react";
import {
  CALLS_PAGE,
  callActive,
  callModelLabel,
  callTitle,
  dismissCalls,
  type ManagedCallSummary,
  startedLabel,
} from "../../managedCalls";
import { invalidateAnchoredCalls } from "../../useBackgroundTasks";
import { recordUndo } from "../../undoActions";

export interface CleanupRow {
  id: string;
  title: string;
  detail: string;
}

export function endedCallRows(parent: string, calls: readonly ManagedCallSummary[]): CleanupRow[] {
  return calls
    .filter((call) => call.placement.parent_session_id === parent && !callActive(call.state))
    .map((call) => ({
      id: call.call_id,
      title: `${callTitle(call)} · ${call.state}`,
      detail: `${callModelLabel(call)} · ${startedLabel(call.created_at_ms)}`,
    }));
}

export interface CleanupSelection {
  parent: string;
  rows: readonly CleanupRow[];
  selected: readonly string[];
}

export function openCleanupSelection(
  parent: string,
  rows: readonly CleanupRow[],
): CleanupSelection {
  return { parent, rows: [...rows], selected: rows.map((row) => row.id) };
}

export function toggleCleanupSelection(
  selection: CleanupSelection,
  id: string,
  checked: boolean,
): CleanupSelection {
  if (!selection.rows.some((row) => row.id === id)) return selection;
  const next = new Set(selection.selected);
  if (checked) next.add(id);
  else next.delete(id);
  return { ...selection, selected: [...next] };
}

/** Pass only the frozen selected ids. Return receipts for successful earlier
 * batches even when a later batch fails, so Undo stays accurate. */
export async function dismissCleanupSelection(
  selection: CleanupSelection,
  dismiss: (parent: string, ids: string[]) => Promise<string[]>,
): Promise<{ changed: string[]; error: string | null }> {
  const rows = new Set(selection.rows.map((row) => row.id));
  const selected = [...new Set(selection.selected.filter((id) => rows.has(id)))];
  const changed: string[] = [];
  try {
    for (let index = 0; index < selected.length; index += CALLS_PAGE)
      changed.push(...(await dismiss(selection.parent, selected.slice(index, index + CALLS_PAGE))));
    return { changed, error: null };
  } catch (reason) {
    return { changed, error: reason instanceof Error ? reason.message : "Could not clear calls" };
  }
}

export function useDesktopCallCleanupController(
  parent: string,
  calls: readonly ManagedCallSummary[],
  onChange: () => void,
) {
  const [selection, setSelection] = useState<CleanupSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const settled = endedCallRows(parent, calls);
  const active = selection?.parent === parent ? selection : null;

  async function clear(): Promise<void> {
    if (inFlight.current || !active || active.selected.length === 0) return;
    const frozen = active;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await dismissCleanupSelection(frozen, (owner, ids) =>
        dismissCalls(owner, ids, true),
      );
      setError(result.error);
      const changed = new Set(result.changed);
      setSelection((current) => {
        if (current !== frozen) return current;
        if (result.error === null) return null;
        return {
          ...current,
          rows: current.rows.filter((row) => !changed.has(row.id)),
          selected: current.selected.filter((id) => !changed.has(id)),
        };
      });
      if (changed.size > 0) {
        const ids = [...changed];
        recordUndo(ids.length === 1 ? "1 call cleared" : `${ids.length} calls cleared`, [
          { kind: "restore_calls", parent: frozen.parent, ids },
        ]);
        invalidateAnchoredCalls(frozen.parent, ids);
        onChange();
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return {
    open: active !== null,
    rows: active?.rows ?? [],
    selected: active?.selected ?? [],
    busy,
    error,
    canOpen: !busy && settled.length > 0,
    onOpen: () => {
      if (!inFlight.current && settled.length) {
        setError(null);
        setSelection(openCleanupSelection(parent, settled));
      }
    },
    onClose: () => {
      if (!inFlight.current) setSelection(null);
    },
    onSelect: (id: string, checked: boolean) => {
      if (!inFlight.current)
        setSelection((current) => (current ? toggleCleanupSelection(current, id, checked) : null));
    },
    onSelectAll: (checked: boolean) => {
      if (!inFlight.current)
        setSelection((current) =>
          current
            ? {
                ...current,
                selected: checked ? current.rows.map((row) => row.id) : [],
              }
            : null,
        );
    },
    onConfirm: () => {
      void clear();
    },
  };
}
