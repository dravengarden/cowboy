// One transaction grammar for rows, tabs and the touch sheet. Editing is
// separate from delivery: another item can be edited while a durable rename
// is being acknowledged. A refusal keeps the exact authored text for Retry.
import { imeOwnsEditable, isImeKeyEvent } from "../imeKey";

export type RenameSurface = "sidebar" | "tab" | "title";
export interface RenameTarget {
  key: string;
  kind: "session" | "folder" | "draft";
  title: string;
  normalize?: (value: string) => string | null;
  save: (title: string) => Promise<void>;
  surface: RenameSurface;
  anchor?: HTMLElement | null;
}

export interface RenameEdit {
  id: number;
  target: RenameTarget;
  value: string;
  validation?: string | undefined;
}
export interface RenameFailure extends RenameEdit {
  message: string;
}
interface RenameSnapshot {
  editing: RenameEdit | null;
  pending: readonly RenameEdit[];
  failures: readonly RenameFailure[];
}

export function renameKeyIntent(
  event: Pick<
    KeyboardEvent,
    "key" | "keyCode" | "isComposing" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey"
  >,
  composing: boolean,
  endedAt: number,
  now = Date.now(),
): "save" | "cancel" | null {
  if (
    isImeKeyEvent(event) ||
    imeOwnsEditable(composing, endedAt, now) ||
    event.altKey ||
    event.shiftKey
  )
    return null;
  if (event.key === "Enter") return "save";
  if (event.key === "Escape" && !event.metaKey && !event.ctrlKey) return "cancel";
  return null;
}

export function renameValue(target: RenameTarget, value: string): string | null {
  return target.normalize ? target.normalize(value) : value.trim() || null;
}

export function createRenameController() {
  let nextId = 0;
  let state: RenameSnapshot = { editing: null, pending: [], failures: [] };
  const listeners = new Set<() => void>();
  function publish(patch: Partial<RenameSnapshot>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }
  function settle(edit: RenameEdit, error?: unknown) {
    if (!state.pending.some((item) => item.id === edit.id)) return;
    publish({
      pending: state.pending.filter((item) => item.id !== edit.id),
      ...(error !== undefined && {
        failures: [
          ...state.failures,
          { ...edit, message: error instanceof Error ? error.message : String(error) },
        ],
      }),
    });
  }
  function finish(id: number, reason: "save" | "cancel" | "blur"): boolean {
    const edit = state.editing;
    if (!edit || edit.id !== id) return false;
    const title = renameValue(edit.target, edit.value);
    if (reason === "cancel" || !edit.value.trim() || title === edit.target.title) {
      publish({ editing: null });
      return true;
    }
    if (title === null) {
      if (reason === "save") {
        publish({ editing: { ...edit, validation: "Enter a valid name." } });
        return false;
      }
      // A blur must not keep an invalid field focused or discard its text.
      publish({
        editing: null,
        failures: [...state.failures, { ...edit, message: "The name is not valid." }],
      });
      return true;
    }
    publish({ editing: null, pending: [...state.pending, edit] });
    // The optimistic model starts in the same turn; pending lasts until the
    // exact write acknowledges, not until the input disappears.
    void (async () => {
      try {
        await edit.target.save(title);
        settle(edit);
      } catch (error) {
        settle(edit, error ?? new Error("Rename failed"));
      }
    })();
    return true;
  }
  function open(target: RenameTarget, value = target.title): boolean {
    if (state.pending.some((item) => item.target.key === target.key)) return false;
    if (state.editing?.target.key === target.key) return false;
    if (state.editing) finish(state.editing.id, "blur");
    publish({
      editing: { id: ++nextId, target, value },
      failures: state.failures.filter((item) => item.target.key !== target.key),
    });
    return true;
  }
  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open,
    change(id: number, value: string) {
      if (state.editing?.id === id)
        publish({ editing: { ...state.editing, value, validation: undefined } });
    },
    finish,
    dismiss(id: number) {
      publish({ failures: state.failures.filter((item) => item.id !== id) });
    },
    retry(failure: RenameFailure) {
      if (!state.failures.some((item) => item.id === failure.id)) return;
      open(failure.target, failure.value);
    },
    reset() {
      publish({ editing: null, pending: [], failures: [] });
    },
  };
}

export const renameController = createRenameController();
