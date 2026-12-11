import { apiFetchJson, type ApiFetchOptions } from "../api/httpClient";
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
  // Kept snapshots never change, so a fetched one serves every later open.
  const snapshots = new Map<string, DraftDocument>();
  function remember(document: DraftDocument): void {
    const key = `${document.id}:${String(document.revision)}`;
    snapshots.delete(key);
    snapshots.set(key, document);
    while (snapshots.size > SNAPSHOT_CACHE) {
      snapshots.delete(snapshots.keys().next().value!);
    }
  }
  const historyPath = (id: string, rest = ""): string =>
    `/api/drafts/${encodeURIComponent(id)}/history${rest}`;
  /** The History list, newest first, without content. A Controller older
   * than the index answers 404; its full list then fills the cache too. */
  async function historyIndex(id: string): Promise<DraftSnapshotSummary[]> {
    const response = await request(historyPath(id, "/index"), { expectedStatuses: [404] });
    if (response.status === 404) {
      const legacy = await request(historyPath(id));
      if (!legacy.ok) throw new Error("Could not load recovery history");
      const documents = ((await apiFetchJson(legacy)) as unknown[]).map(decodeDraft);
      for (const document of documents) remember(document);
      return documents.map(snapshotSummary);
    }
    if (!response.ok) throw new Error("Could not load recovery history");
    const index = (await apiFetchJson(response)) as unknown;
    if (!Array.isArray(index)) throw new Error("Invalid recovery history");
    return index.map(decodeSnapshotSummary);
  }
  /** One version with its text and attachments, fetched once. */
  async function historySnapshot(id: string, revision: number): Promise<DraftDocument> {
    const cached = snapshots.get(`${id}:${String(revision)}`);
    if (cached) {
      remember(cached);
      return cached;
    }
    const response = await request(historyPath(id, `/${String(revision)}`));
    if (response.status === 404) {
      throw new Error("This version is no longer kept");
    }
    if (!response.ok) throw new Error("Could not load this version");
    const document = decodeDraft(await apiFetchJson(response));
    if (document.id !== id || document.revision !== revision) {
      throw new Error("Recovery history changed identity");
    }
    remember(document);
    return document;
  }
  /** Fetch `revisions` ahead of the user, one at a time and only while the
   * link is unconstrained and the page visible; stops on `signal`. */
  async function prefetchHistory(
    id: string,
    revisions: readonly number[],
    signal: AbortSignal,
  ): Promise<void> {
    for (const revision of revisions) {
      if (snapshots.has(`${id}:${String(revision)}`)) continue;
      try {
        await whenBackgroundTransferAllowed(signal);
        if (signal.aborted) return;
        await historySnapshot(id, revision);
      } catch {
        // A prefetch never surfaces errors; opening the version retries.
        if (signal.aborted) return;
      }
    }
  }
  return { snapshots, remember, historyIndex, historySnapshot, prefetchHistory };
}
