import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  createPinnedDoc,
  fetchPinnedDocs,
  fetchSessionPinnedDocs,
  patchPinnedDoc,
  deletePinnedDoc,
  type CreatePinnedDoc,
  type PatchPinnedDoc,
  type SessionPinnedDoc,
  type SessionPinnedDocs,
} from "../api/pinnedDocsApi";
import { lowPriorityInterval } from "../network/bandwidth";
import { productSessionSignal } from "../productSessionEnd";
import { EMPTY_SESSION_PINS, NO_PINNED_DOCS } from "./model";

type Listener = () => void;
interface ListResource<T> {
  value: T;
  loaded: boolean;
  stop?: () => void;
  listeners: Set<Listener>;
  generation: number;
  request: Promise<void> | undefined;
  read: () => Promise<T>;
}

function resource<T>(value: T, read: () => Promise<T>): ListResource<T> {
  return { value, loaded: false, listeners: new Set(), generation: 0, request: undefined, read };
}

const library = resource<readonly SessionPinnedDoc[]>(
  NO_PINNED_DOCS,
  async () => (await fetchPinnedDocs(true, productSessionSignal())).docs,
);
const knownDocs = new Map<string, SessionPinnedDoc>();
const bySession = new Map<string, ListResource<SessionPinnedDocs>>();

function sessionResource(id: string) {
  let current = bySession.get(id);
  if (!current) {
    current = resource(EMPTY_SESSION_PINS, () =>
      fetchSessionPinnedDocs(id, productSessionSignal()),
    );
    bySession.set(id, current);
  }
  return current;
}

function publish<T>(entry: ListResource<T>, next: T, firstRead = false) {
  // Polling normally returns identical metadata; retain referential identity
  // so the shared Sessions tree and unchanged transcript rows do not repaint.
  const changed = JSON.stringify(entry.value) !== JSON.stringify(next);
  if (!changed && !firstRead) return;
  if (changed) entry.value = next;
  for (const listener of entry.listeners) listener();
}

function refresh<T>(entry: ListResource<T>): Promise<void> {
  if (entry.request) return entry.request;
  const generation = entry.generation;
  const signal = productSessionSignal();
  const request = entry
    .read()
    .then((next) => {
      if (signal.aborted || generation !== entry.generation) return;
      const firstRead = !entry.loaded;
      entry.loaded = true;
      publish(entry, next, firstRead);
    })
    .catch(() => {
      // The older Controller and offline boot remain usable. A direct open or
      // mutation reports its own error; the passive list retains known metadata.
    })
    .finally(() => {
      if (entry.request === request) entry.request = undefined;
    });
  entry.request = request;
  return request;
}

function invalidate<T>(entry: ListResource<T>) {
  entry.generation++;
  entry.request = undefined;
  if (entry.listeners.size) void refresh(entry);
}

function observe<T>(entry: ListResource<T>, listener: Listener) {
  entry.listeners.add(listener);
  if (entry.listeners.size === 1) {
    const wake = () => {
      void refresh(entry);
    };
    wake();
    const stop = lowPriorityInterval(wake, 30_000);
    globalThis.addEventListener("focus", wake);
    globalThis.addEventListener("online", wake);
    entry.stop = () => {
      stop();
      globalThis.removeEventListener("focus", wake);
      globalThis.removeEventListener("online", wake);
    };
  }
  return () => {
    entry.listeners.delete(listener);
    if (!entry.listeners.size) entry.stop?.();
  };
}

function useResource<T>(entry: ListResource<T> | undefined, fallback: T) {
  const subscribe = useCallback(
    (listener: Listener) => (entry ? observe(entry, listener) : () => {}),
    [entry],
  );
  const get = () => entry?.value ?? fallback;
  return useSyncExternalStore(subscribe, get, get);
}

export function usePinnedDocLibrary() {
  return useResource(library, NO_PINNED_DOCS);
}

const subscribeLibrary = (listener: Listener) => observe(library, listener);
const libraryLoaded = () => library.loaded;

/** Keep unopened, persisted tabs through offline boot; only a successful
 * owner inventory can prove that a promoted document disappeared. */
export function usePinnedDocLibraryReady() {
  return useSyncExternalStore(subscribeLibrary, libraryLoaded, libraryLoaded);
}

export function useSessionPinnedDocs(id?: string | null) {
  return useResource(id ? sessionResource(id) : undefined, EMPTY_SESSION_PINS);
}

/** A root work strip can retain reviews from several folded conversations.
 * Observe only the owners of its open pins, with shared resource polling. */
export function useSessionPinnedDocLists(ids: readonly string[]) {
  const key = JSON.stringify([...new Set(ids)].sort());
  const resources = useMemo(() => (JSON.parse(key) as string[]).map(sessionResource), [key]);
  const subscribe = useCallback((listener: Listener) => {
    const releases = resources.map((entry) => observe(entry, listener));
    return () => releases.forEach((release) => release());
  }, [resources]);
  const get = useMemo(() => {
    let values = resources.map((entry) => entry.value);
    return () => {
      if (resources.some((entry, index) => entry.value !== values[index]))
        values = resources.map((entry) => entry.value);
      return values;
    };
  }, [resources]);
  return useSyncExternalStore(subscribe, get, get);
}

export function knownPinnedDoc(id: string): SessionPinnedDoc | undefined {
  const fromLibrary = library.value.find((doc) => doc.id === id);
  if (fromLibrary) return fromLibrary;
  for (const resource of bySession.values()) {
    const doc = resource.value.docs.find((candidate) => candidate.id === id);
    if (doc) return doc;
  }
  return knownDocs.get(id);
}

export function refreshPinnedDocs(sessionId?: string | null) {
  invalidate(library);
  if (sessionId) invalidate(sessionResource(sessionId));
}

export function rememberPinnedDoc(doc: SessionPinnedDoc) {
  if (productSessionSignal().aborted) return;
  knownDocs.set(doc.id, doc);
  const replace = (docs: readonly SessionPinnedDoc[], include: boolean) =>
    docs.some((candidate) => candidate.id === doc.id)
      ? docs.flatMap((candidate) =>
          candidate.id === doc.id ? (include ? [doc] : []) : [candidate],
        )
      : include
        ? [doc, ...docs]
        : docs;
  publish(library, replace(library.value, doc.promoted_to_sidebar));
  if (doc.session_id) {
    const entry = sessionResource(doc.session_id);
    publish(entry, {
      ...entry.value,
      docs: replace(entry.value.docs, doc.status === "active" && doc.trashed_at_ms == null),
    });
  }
}

export const PINNED_DOC_CHANGED = "cowboy:pinned-doc-changed";
export type PinnedDocChange = { id: string; doc: SessionPinnedDoc | null };

function announceChange(id: string, doc: SessionPinnedDoc | null) {
  if (!productSessionSignal().aborted)
    globalThis.dispatchEvent(
      new CustomEvent<PinnedDocChange>(PINNED_DOC_CHANGED, { detail: { id, doc } }),
    );
}

export async function pinDocument(sessionId: string, input: CreatePinnedDoc) {
  const detail = await createPinnedDoc(sessionId, input, productSessionSignal());
  rememberPinnedDoc(detail.doc);
  refreshPinnedDocs(sessionId);
  return detail;
}

export async function updatePinnedDoc(id: string, input: PatchPinnedDoc) {
  const doc = await patchPinnedDoc(id, input, productSessionSignal());
  rememberPinnedDoc(doc);
  refreshPinnedDocs(doc.session_id);
  announceChange(id, doc);
  return doc;
}

export async function removePinnedDoc(id: string) {
  await deletePinnedDoc(id, productSessionSignal());
  const doc = knownPinnedDoc(id);
  knownDocs.delete(id);
  publish(
    library,
    library.value.filter((entry) => entry.id !== id),
  );
  for (const entry of bySession.values()) {
    publish(entry, {
      ...entry.value,
      docs: entry.value.docs.filter((candidate) => candidate.id !== id),
    });
  }
  refreshPinnedDocs(doc?.session_id);
  announceChange(id, null);
}
