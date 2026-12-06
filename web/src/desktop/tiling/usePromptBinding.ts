import { EditorView } from "@codemirror/view";
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { SessionMeta } from "../../protocol";
import { getDraft } from "../../draftStore";
import { desktopCompositionActive } from "../commands/keyIntent";
import type { StageStore } from "../stage/deviceLocalStore";
import {
  boundPromptTarget,
  createPromptTargetStore,
  promptDraft,
  promptEditorBinding,
  setWritableTargets,
  swapPromptTarget,
  togglePromptPin,
  writePromptDraft,
  type PromptTarget,
  type PromptTargetState,
} from "../stage/promptTargetStore";
import type { TilingState } from "../stage/tilingStore";
import { activeTab, projectPromptTargets } from "./stageModel";

function sameTargets(previous: readonly PromptTarget[], next: readonly PromptTarget[]) {
  return (
    previous.length === next.length &&
    previous.every(
      (target, index) =>
        target.paneId === next[index]?.paneId && target.sessionId === next[index]?.sessionId,
    )
  );
}

function promptEditor(sessionId: string): EditorView | null {
  const host = document.querySelector(`[data-cockpit-prompt-session="${CSS.escape(sessionId)}"]`);
  // The parked New Prompt editor is mounted alongside an active Queue/Draft
  // edit. Read its caret, never the other buffer's selection.
  const editor =
    host?.querySelector<HTMLElement>(
      "[data-cockpit-prompt-editor] .cm-editor, [data-desktop-new-prompt] .cm-editor",
    ) ?? host?.querySelector<HTMLElement>(".cm-editor");
  return editor ? EditorView.findFromDOM(editor) : null;
}

function snapshotOutgoing(state: PromptTargetState): PromptTargetState {
  const binding = promptEditorBinding(state);
  if (!binding) return state;
  const saved = getDraft(binding.sessionId);
  const editor = promptEditor(binding.sessionId);
  const previous = promptDraft(state, binding.sessionId);
  const selection = editor?.state.selection.main ?? previous.caret;
  return writePromptDraft(state, binding, previous.draftRevision, {
    text: saved.text,
    attachments: saved.attachments,
    caret: { anchor: selection.anchor, head: selection.head },
    composing: false,
  });
}

function chooseTarget(
  store: StageStore<PromptTargetState>,
  target: PromptTarget,
  explicit: boolean,
) {
  if (desktopCompositionActive() || promptEditor(store.get().target?.sessionId ?? "")?.composing)
    return false;
  store.update((state) => {
    // Existing Composer owns the durable per-session draft and attachment
    // handoff. Save its exact outgoing caret before the keyed mount changes.
    const saved = snapshotOutgoing(state);
    return swapPromptTarget(saved, target, { explicit }).state;
  });
  return true;
}

/** One explicit binding, independently of the shell's activeSessionId. The
 * legacy Composer's immutable sessionId continues to own send/queue/etc;
 * T3.2 plugs its send-envelope capture into this same binding store. */
export function usePromptBinding(
  rootKey: string,
  stage: TilingState,
  sessions: ReadonlyMap<string, SessionMeta>,
) {
  const stores = useRef(new Map<string, StageStore<PromptTargetState>>());
  const store = useMemo(() => {
    const previous = stores.current.get(rootKey);
    const next = previous ?? createPromptTargetStore(rootKey);
    stores.current.delete(rootKey);
    stores.current.set(rootKey, next);
    if (stores.current.size > 12) stores.current.delete(stores.current.keys().next().value!);
    return next;
  }, [rootKey]);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const targets = useMemo(() => projectPromptTargets(stage, sessions), [stage, sessions]);
  const focused = activeTab(stage)?.surface;
  const wanted =
    focused?.kind === "session"
      ? targets.find((target) => target.sessionId === focused.sessionId)
      : undefined;
  const pending = useRef<{ store: typeof store; target: PromptTarget; explicit: boolean } | null>(
    null,
  );
  const lastFocus = useRef<{
    store: typeof store;
    sessionId: string | null;
    paneId: number | null;
  } | null>(null);
  const [compositionEpoch, setCompositionEpoch] = useState(0);
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ended = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setCompositionEpoch((n) => n + 1), 80);
    };
    document.addEventListener("compositionend", ended);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("compositionend", ended);
    };
  }, []);
  useLayoutEffect(() => {
    if (!sameTargets(store.get().writableTargets, targets))
      store.update((current) => setWritableTargets(current, targets));
    const current = store.get();
    const requested = pending.current?.store === store ? pending.current : null;
    const focusChanged =
      lastFocus.current?.store !== store ||
      lastFocus.current.sessionId !== (wanted?.sessionId ?? null) ||
      lastFocus.current.paneId !== (wanted?.paneId ?? null);
    lastFocus.current = {
      store,
      sessionId: wanted?.sessionId ?? null,
      paneId: wanted?.paneId ?? null,
    };
    const next =
      requested?.target ??
      (current.pinned
        ? undefined
        : ((focusChanged ? wanted : undefined) ??
          (!boundPromptTarget(current)
            ? (wanted ?? targets.find((t) => t.sessionId === rootKey))
            : undefined)));
    if (!next || (current.pinned && !requested?.explicit)) return;
    if (current.target?.sessionId === next.sessionId && current.target.paneId === next.paneId) {
      pending.current = null;
      return;
    }
    if (chooseTarget(store, next, requested?.explicit ?? false)) pending.current = null;
    else pending.current = { store, target: next, explicit: requested?.explicit ?? false };
  }, [store, targets, wanted, rootKey, compositionEpoch]);

  const select = useCallback(
    (target: PromptTarget) => {
      if (!chooseTarget(store, target, true)) pending.current = { store, target, explicit: true };
    },
    [store],
  );
  const togglePin = useCallback(() => {
    const state = store.update(togglePromptPin);
    if (!state.pinned && wanted && !chooseTarget(store, wanted, false))
      pending.current = { store, target: wanted, explicit: false };
  }, [store, wanted]);
  const snapshot = () => {
    if (desktopCompositionActive() || promptEditor(store.get().target?.sessionId ?? "")?.composing)
      return false;
    store.update(snapshotOutgoing);
    return true;
  };
  // Re-check against the current facts in render, not the previous effect's
  // authority. A removed target cannot leave a live send control for a frame.
  const bound = state.target
    ? (targets.find((target) => target.sessionId === state.target?.sessionId) ?? null)
    : null;
  return {
    store,
    state,
    targets,
    bound,
    select,
    togglePin,
    snapshot,
  };
}

/** A binding change remounts only the Prompt. Its persisted text/attachments
 * are seeded by Composer; restore the saved selection after CM6 is ready. */
export function useRestorePromptCaret(store: StageStore<PromptTargetState>, sessionId: string) {
  useLayoutEffect(() => {
    const saved = store.get().drafts.get(sessionId);
    if (!saved) return;
    let frame = 0;
    const restore = (tries: number) => {
      const editor = promptEditor(sessionId);
      if (editor) {
        if (editor.state.doc.toString() === saved.text && !editor.composing) {
          const limit = editor.state.doc.length;
          editor.dispatch({
            selection: {
              anchor: Math.min(saved.caret.anchor, limit),
              head: Math.min(saved.caret.head, limit),
            },
          });
        }
      } else if (tries > 0) frame = requestAnimationFrame(() => restore(tries - 1));
    };
    restore(60);
    return () => cancelAnimationFrame(frame);
  }, [sessionId, store]);
}
