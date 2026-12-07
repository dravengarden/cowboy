import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { SessionMeta } from "../../protocol";
import { readBoundPromptSnapshot } from "../prompt/usePromptBinding";
import { desktopCompositionActive } from "../commands/keyIntent";
import type { StageStore } from "../stage/deviceLocalStore";
import {
  boundPromptTarget,
  createPromptTargetStore,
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

/** Capture the mounted editor, then swap binding and snapshot atomically.
 * The composer owns the draft text and attachments; the stage never reads a
 * different (e.g. parked Queue) editor from the DOM. */
export function chooseTarget(
  store: StageStore<PromptTargetState>,
  target: PromptTarget,
  explicit: boolean,
) {
  if (desktopCompositionActive()) return false;
  const outgoing = readBoundPromptSnapshot(store);
  const result = swapPromptTarget(store.get(), target, {
    explicit,
    ...(outgoing ? { outgoing } : {}),
  });
  if (result.status === "composing" || result.status === "stale") return false;
  store.update(() => result.state);
  return true;
}

// The stage observes binding authority, not editor-local draft mutations.
export function createPromptStageSnapshot(store: StageStore<PromptTargetState>) {
  let cached = store.get();
  return () => {
    const next = store.get();
    if (
      cached.target !== next.target ||
      cached.pinned !== next.pinned ||
      cached.bindingRevision !== next.bindingRevision ||
      cached.writableTargets !== next.writableTargets
    ) {
      cached = next;
    }
    return cached;
  };
}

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
  const getSnapshot = useMemo(() => createPromptStageSnapshot(store), [store]);
  const state = useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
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
      if (!pending.current) return;
      timer = setTimeout(() => {
        if (pending.current) setCompositionEpoch((n) => n + 1);
      }, 80);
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
    if (desktopCompositionActive()) return false;
    const outgoing = readBoundPromptSnapshot(store);
    if (!outgoing) return true; // No mounted editor.
    if (outgoing.draft.composing) return false;
    const { binding, draft } = outgoing;
    const current = store.get();
    if (
      current.bindingRevision !== binding.bindingRevision ||
      current.target?.sessionId !== binding.sessionId ||
      (current.drafts.get(binding.sessionId)?.draftRevision ?? 0) !== draft.draftRevision
    )
      return false;
    store.update((state) => writePromptDraft(state, binding, draft.draftRevision, draft));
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
