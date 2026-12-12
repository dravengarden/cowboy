import { apiFetchJson, type ApiFetchOptions } from "../api/httpClient";
import { RecoverablePayloadCache } from "../clientResources/payloadBudget";
import type { ProductCache } from "../productSyncDatabase";
import type { ClientSnapshot, LocalPersistence } from "@cowboy/state-sync";
import { whenBackgroundTransferAllowed } from "../network/bandwidth";
import {
  decodeDraft,
  decodeSnapshotSummary,
  type DraftDocument,
  type DraftMetadata,
  type DraftSnapshotSummary,
  snapshotSummary,
} from "./model";

/** Recovery snapshots held in memory; each may carry attachment bytes. */
const SNAPSHOT_CACHE = 24;

export interface DraftDocumentSnapshot {
  readonly document: DraftDocument | null;
  readonly phase: "loading" | "saved" | "local" | "saving" | "conflict" | "error";
  readonly error: string | null;
  readonly remote: DraftDocument | null;
}
export interface DraftLibrarySnapshot {
  readonly entries: readonly DraftMetadata[];
  readonly loaded: boolean;
  readonly error: string | null;
}
/** The local edit and the newer text are too divergent to merge. */
export class DraftMergeError extends Error {
  constructor() {
    super("This draft changed too much elsewhere to merge automatically");
  }
}

export interface RepositoryOptions {
  persistence(id: string): LocalPersistence<ClientSnapshot<DraftDocument | null>>;
  cache: ProductCache<readonly DraftMetadata[]>;
  localIds(): Promise<string[]>;
  peekLocal?(id: string): Promise<ClientSnapshot<DraftDocument | null> | null>;
  discardLocal?(id: string): Promise<void>;
  discardLocalIf?(
    id: string,
    check: (stored: ClientSnapshot<DraftDocument | null> | null) => boolean,
  ): Promise<boolean>;
  request(path: string, init?: ApiFetchOptions): Promise<Response>;
  signal: AbortSignal;
  /** One-line user notice, e.g. a version kept as a separate draft. */
  notify?(message: string): void;
}

export function createDraftHistoryClient(request: RepositoryOptions["request"]) {
  const snapshots = new RecoverablePayloadCache<DraftDocument>(SNAPSHOT_CACHE);
  const inFlight = new Map<string, { pending: number; controller: AbortController }>();
  let legacy = false;
  let disposed = false;

  const snapshotKey = (id: string, revision: number): string => `${id}:${revision}`;
  const historyPath = (id: string, rest = ""): string =>
    `/api/drafts/${encodeURIComponent(id)}/history${rest}`;
  function remember(document: DraftDocument): void {
    snapshots.set(snapshotKey(document.id, document.revision), document);
  }
  async function withHistoryRead<T>(
    id: string,
    read: (lifetime: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (disposed) throw new Error("Draft account was closed");
    const owner = inFlight.get(id) ?? { pending: 0, controller: new AbortController() };
    owner.pending++;
    inFlight.set(id, owner);
    const lifetime = signal ? AbortSignal.any([owner.controller.signal, signal]) : owner.controller.signal;
    try {
      return await read(lifetime);
    } finally {
      if (--owner.pending === 0 && inFlight.get(id) === owner) inFlight.delete(id);
    }
  }
  async function readLegacyHistory(id: string): Promise<DraftDocument[]> {
    const response = await request(historyPath(id));
    if (!response.ok) throw new Error("Could not load recovery history");
    const history = await apiFetchJson(response);
    if (!Array.isArray(history)) throw new Error("Invalid recovery history");
    const documents = history.map(decodeDraft);
    if (documents.some((document) => document.id !== id)) throw new Error("Recovery history changed identity");
    return documents;
  }

  /** The History list, newest first. Old Controllers return the versions inline. */
  async function historyIndex(id: string): Promise<DraftSnapshotSummary[]> {
    return withHistoryRead(id, async (lifetime) => {
      const response = await request(historyPath(id, "/index"), { expectedStatuses: [404] });
      lifetime.throwIfAborted();
      if (response.status === 404) {
        const documents = await readLegacyHistory(id);
        lifetime.throwIfAborted();
        legacy = true;
        const summaries = documents.map(snapshotSummary);
        // Give the newest versions priority when the cache cannot keep the list.
        for (const document of documents.reverse()) remember(document);
        return summaries;
      }
      if (!response.ok) throw new Error("Could not load recovery history");
      const index = await apiFetchJson(response);
      lifetime.throwIfAborted();
      if (!Array.isArray(index)) throw new Error("Invalid recovery history");
      legacy = false;
      return index.map(decodeSnapshotSummary);
    });
  }

  async function loadSnapshot(id: string, revision: number, lifetime: AbortSignal): Promise<DraftDocument> {
    let document: DraftDocument | undefined;
    if (legacy) {
      document = (await readLegacyHistory(id)).find((entry) => entry.revision === revision);
    } else {
      const response = await request(historyPath(id, `/${revision}`));
      lifetime.throwIfAborted();
      if (response.status !== 404) {
        if (!response.ok) throw new Error("Could not load this version");
        document = decodeDraft(await apiFetchJson(response));
      }
    }
    lifetime.throwIfAborted();
    if (!document) throw new Error("This version is no longer kept");
    if (document.id !== id || document.revision !== revision) {
      throw new Error("Recovery history changed identity");
    }
    remember(document);
    return document;
  }
  async function historySnapshot(id: string, revision: number): Promise<DraftDocument> {
    const cached = snapshots.get(snapshotKey(id, revision));
    if (cached) return cached;
    return withHistoryRead(id, (lifetime) => loadSnapshot(id, revision, lifetime));
  }
  /** Fetch `revisions` ahead of the user, one at a time and only while the
   * link is unconstrained and the page visible; stops on `signal`. */
  async function prefetchHistory(
    id: string,
    revisions: readonly number[],
    signal: AbortSignal,
  ): Promise<void> {
    if (disposed || legacy || signal.aborted) return;
    await withHistoryRead(id, async (lifetime) => {
      for (const revision of revisions) {
        if (legacy || lifetime.aborted) return;
        const key = snapshotKey(id, revision);
        if (snapshots.peek(key)) continue;
        try {
          await whenBackgroundTransferAllowed(lifetime);
          if (legacy || lifetime.aborted) return;
          if (!snapshots.peek(key)) await loadSnapshot(id, revision, lifetime);
        } catch {
          // Opening the version retries a failed prefetch.
          if (lifetime.aborted) return;
        }
      }
    }, signal);
  }
  function forget(id: string): void {
    inFlight.get(id)?.controller.abort(new Error("This version is no longer kept"));
    inFlight.delete(id);
    const prefix = `${id}:`;
    for (const key of snapshots.keys()) {
      if (key.startsWith(prefix)) snapshots.delete(key);
    }
  }
  function dispose(): void {
    disposed = true;
    for (const { controller } of inFlight.values()) controller.abort(new Error("Draft account was closed"));
    inFlight.clear();
    snapshots.clear();
  }
  return { historyIndex, historySnapshot, prefetchHistory, forget, dispose };
}
