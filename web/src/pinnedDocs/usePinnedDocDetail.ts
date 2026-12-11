import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchPinnedDoc,
  reloadPinnedDoc,
  PinnedDocRequestError,
  type PinnedDocDetail,
} from "../api/pinnedDocsApi";
import { lowPriorityPoll } from "../network/bandwidth";
import { productSessionSignal } from "../productSessionEnd";
import {
  rememberPinnedDoc,
  forgetPinnedDoc,
  PINNED_DOC_CHANGED,
  type PinnedDocChange,
} from "./library";

interface Snapshot {
  id: string;
  detail?: PinnedDocDetail;
  error?: string;
  generation: number;
  busy: boolean;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function sameDetail(a: PinnedDocDetail, b: PinnedDocDetail) {
  // Large Markdown blocks retain identity across a no-change poll. Only
  // serialize the bounded metadata, never snapshot bytes.
  const { text: aText, previous_text: aPrevious, spec: aSpec, ...aMetadata } = a;
  const { text: bText, previous_text: bPrevious, spec: bSpec, ...bMetadata } = b;
  return (
    aText === bText &&
    aPrevious === bPrevious &&
    aSpec?.digest === bSpec?.digest &&
    aSpec?.path === bSpec?.path &&
    aSpec?.spec_meta?.id === bSpec?.spec_meta?.id &&
    aSpec?.derived_state === bSpec?.derived_state &&
    aSpec?.truncated === bSpec?.truncated &&
    aSpec?.approved_blob === bSpec?.approved_blob &&
    JSON.stringify(aMetadata) === JSON.stringify(bMetadata)
  );
}

export function usePinnedDocDetail(id: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ id, generation: 0, busy: false });
  const live = useRef({
    id,
    epoch: 0,
    busy: false,
    mounted: false,
    request: undefined as AbortController | undefined,
  });
  const query = useCallback(
    async (reload: boolean) => {
      const state = live.current;
      if (!state.mounted || state.id !== id || state.busy || productSessionSignal().aborted)
        return undefined;
      const epoch = ++state.epoch;
      state.request?.abort();
      const abort = new AbortController();
      state.request = abort;
      if (reload) {
        state.busy = true;
        setSnapshot((previous) => ({ ...previous, busy: true }));
      }
      const valid = () =>
        state.mounted &&
        state.id === id &&
        state.epoch === epoch &&
        !productSessionSignal().aborted;
      try {
        const reader = reload ? reloadPinnedDoc : fetchPinnedDoc;
        const detail = await reader(id, AbortSignal.any([abort.signal, productSessionSignal()]));
        if (!valid()) return undefined;
        rememberPinnedDoc(detail.doc);
        setSnapshot((previous) =>
          !reload &&
          !previous.error &&
          !previous.busy &&
          previous.detail &&
          sameDetail(previous.detail, detail)
            ? previous
            : {
                id,
                detail,
                busy: false,
                generation: reload ? previous.generation + 1 : previous.generation,
              },
        );
        return detail;
      } catch (error) {
        if (valid()) {
          if (error instanceof PinnedDocRequestError && error.status === 404) forgetPinnedDoc(id);
          setSnapshot((previous) => ({ ...previous, id, error: message(error), busy: false }));
          if (reload) throw error;
        }
        return undefined;
      } finally {
        if (valid()) {
          state.busy = false;
          state.request = undefined;
        }
      }
    },
    [id],
  );
  useEffect(() => {
    const state = live.current;
    state.id = id;
    state.mounted = true;
    state.busy = false;
    setSnapshot({ id, generation: 0, busy: false });
    void query(false);
    const refresh = () => query(false);
    const stop = lowPriorityPoll(refresh, 20_000);
    const focus = () => {
      void refresh();
    };
    const changed = (event: Event) => {
      const change = (event as CustomEvent<PinnedDocChange>).detail;
      if (change.id !== id) return;
      state.epoch++;
      state.request?.abort();
      state.busy = false;
      setSnapshot((previous) =>
        change.doc && previous.detail
          ? { ...previous, busy: false, detail: { ...previous.detail, doc: change.doc } }
          : {
              id,
              busy: false,
              generation: previous.generation,
              error: "Pinned document was removed.",
            },
      );
      if (change.doc) void refresh();
    };
    globalThis.addEventListener(PINNED_DOC_CHANGED, changed);
    globalThis.addEventListener("focus", focus);
    globalThis.addEventListener("online", focus);
    return () => {
      state.epoch++;
      state.request?.abort();
      state.mounted = false;
      stop();
      globalThis.removeEventListener(PINNED_DOC_CHANGED, changed);
      globalThis.removeEventListener("focus", focus);
      globalThis.removeEventListener("online", focus);
    };
  }, [id, query]);
  return {
    ...(snapshot.id === id ? snapshot : { id, generation: 0, busy: false }),
    reload: () => query(true),
    read: () => query(false),
  };
}
