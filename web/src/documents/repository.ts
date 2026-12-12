import { apiFetchJson } from "../api/httpClient";
import { mintShortId, SHORT_ID_TIER_M } from "../shortId";
import type { Mutation } from "@cowboy/state-sync";
import { decodeDraft, type DraftDocument, type DraftMetadata, draftMetadata } from "./model";
import {
  createDraftHistoryClient,
  type DraftDocumentSnapshot,
  type DraftLibrarySnapshot,
  DraftMergeError,
  type RepositoryOptions,
} from "./repositoryHistory";
import { createDraftOwner, type DraftOwnerHost } from "./repositoryOwner";
import {
  collectAbsentCleanIds,
  extractStoredAuthored,
  mergeLibraryEntries,
  PURGED_COPY_NOTICE,
  purgedAnnouncement,
  type PurgeDraftTarget,
  type PurgedDraftReceipt,
  requestPurgeDrafts,
} from "./repositoryPurge";

export { type DraftDocumentSnapshot, type DraftLibrarySnapshot, DraftMergeError };

function newDocumentId(isKnown: (id: string) => boolean): string {
  let id: string;
  do {
    id = mintShortId("doc", SHORT_ID_TIER_M);
  } while (isKnown(id));
  return id;
}

/** Per-document durable replicas keep large bodies out of the library index.
 * Outbox delta merges preserve other tabs' authored operations. The server
 * arbitrates versions. A refused write is merged three-way with the newer
 * server text (Obsidian Sync style) and resent; metadata is last-writer-wins.
 * Only an unmergeable branch stops in the recoverable conflict state. */
export function createDraftRepository(options: RepositoryOptions) {
  const owners = new Map<string, ReturnType<typeof createDraftOwner>>();
  const listeners = new Set<() => void>();
  let library: DraftLibrarySnapshot = {
    entries: [],
    loaded: false,
    error: null,
  };
  let starting: Promise<void> | undefined;
  let refreshing: Promise<void> | undefined;
  let stopped = false;
  let mutationEpoch = 0;
  const history = createDraftHistoryClient(options.request);
  function assertActive(): void {
    if (stopped || options.signal.aborted) {
      throw new Error("Draft account was closed");
    }
  }
  function emit(): void {
    if (!stopped) {
      for (const listener of listeners) listener();
    }
  }
  /** Highest server revision of each document the server has reported. */
  const served = new Map<string, number>();
  const purgedRevisions = new Map<string, number>();
  /** Documents whose index entry is their own local view. */
  const ownViews = new Set<string>();
  function heard({ id, revision }: DraftMetadata): void {
    served.set(id, Math.max(served.get(id) ?? 0, revision));
  }
  function updateIndex(document: DraftDocument | null, base?: number, intent = false): void {
    if (!document || stopped) return;
    const { id } = document;
    const metadata = draftMetadata(document);
    const existing = library.entries.find((d) => d.id === id);
    const newer = existing !== undefined && existing.revision > document.revision;
    const stale =
      base === undefined
        ? newer
        : served.has(id)
          ? served.get(id)! > base
          : newer && !ownViews.has(id) && !intent;
    if (stale) return;
    if (base === undefined) ownViews.delete(id);
    else ownViews.add(id);
    if (existing && JSON.stringify(existing) === JSON.stringify(metadata)) {
      return;
    }
    library = {
      ...library,
      entries: [...library.entries.filter((d) => d.id !== document.id), metadata],
    };
    emit();
  }
  const ownerHost: DraftOwnerHost = {
    options,
    isStopped: () => stopped,
    assertActive,
    bumpMutationEpoch: () => {
      mutationEpoch++;
    },
    saveLibraryCache: () => {
      void options.cache.save(library.entries).catch(() => undefined);
    },
    updateIndex,
    historyIndex: history.historyIndex,
    historySnapshot: history.historySnapshot,
    create: (title, parentId, kind, body, attachments) =>
      create(title, parentId, kind, body, attachments),
    evictPurged: (receipts) => evictPurged(receipts),
  };
  function document(id: string) {
    assertActive();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
      throw new Error("Invalid document id");
    }
    let owner = owners.get(id);
    if (!owner) {
      owner = createDraftOwner(id, ownerHost);
      owners.set(id, owner);
    }
    return owner;
  }
  async function refresh(): Promise<void> {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const startedEpoch = mutationEpoch;
        const response = await options.request("/api/drafts");
        if (!response.ok) {
          throw new Error(
            response.status === 404
              ? "Drafts require the updated Matrix server"
              : "Could not refresh drafts",
          );
        }
        const payload = (await apiFetchJson(response)) as { entries: unknown[] };
        if (!Array.isArray(payload.entries)) throw new Error("Invalid draft library");
        const entries = payload.entries
          .map((e) => draftMetadata(decodeDraft({ ...(e as object), body: "", attachments: [] })))
          .filter((entry) => entry.revision > (purgedRevisions.get(entry.id) ?? 0));
        assertActive();
        const stale = mutationEpoch !== startedEpoch;
        if (!stale) {
          const absent = collectAbsentCleanIds(owners, new Set(entries.map((e) => e.id)));
          if (absent.length > 0) void retireAbsentClean(absent);
        }
        for (const entry of entries) heard(entry);
        ownViews.clear();
        library = {
          entries: stale ? mergeLibraryEntries(library.entries, entries, purgedRevisions) : entries,
          loaded: true,
          error: null,
        };
        for (const owner of owners.values()) owner.reindex();
        await options.cache.save(library.entries);
        emit();
        for (const owner of owners.values()) void owner.resume();
      } catch (error) {
        library = {
          ...library,
          loaded: true,
          error: error instanceof Error ? error.message : "Drafts unavailable",
        };
        emit();
      }
    })().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  }
  async function start(): Promise<void> {
    return (starting ??= (async () => {
      try {
        const cached = await options.cache.load();
        assertActive();
        library = {
          entries: mergeLibraryEntries(library.entries, cached ?? [], purgedRevisions),
          loaded: true,
          error: null,
        };
        emit();
        const ids = await options.localIds();
        await Promise.all(ids.map((id) => document(id).hydrate()));
      } catch (error) {
        library = {
          ...library,
          loaded: true,
          error: error instanceof Error ? error.message : "Local drafts unavailable",
        };
        emit();
      }
      if (!stopped) void refresh();
    })());
  }
  async function retireAbsentClean(ids: readonly string[]): Promise<void> {
    if (stopped || ids.length === 0) return;
    await Promise.all(
      ids.map(async (id) => {
        const owner = owners.get(id);
        if (!owner?.isCleanServerDoc()) return;
        owners.delete(id);
        ownViews.delete(id);
        history.forget(id);
        await owner.dispose().catch(() => undefined);
        await (options.discardLocalIf
          ? options.discardLocalIf(id, (s) => !s || s.pending.length === 0)
          : options.discardLocal?.(id)
        )?.catch(() => undefined);
      }),
    );
  }
  async function evictPurged(receipts: readonly PurgedDraftReceipt[]): Promise<void> {
    if (stopped || receipts.length === 0) return;
    const gone = new Set<string>();
    const jobs: { id: string; owner: ReturnType<typeof createDraftOwner> | undefined }[] = [];
    for (const { id, revision } of receipts) {
      const owner = owners.get(id);
      const currentRev = Math.max(
        served.get(id) ?? 0,
        owner?.knownRevision() ?? 0,
        library.entries.find((e) => e.id === id)?.revision ?? 0,
      );
      if (currentRev >= revision) continue;
      purgedRevisions.set(id, Math.max(purgedRevisions.get(id) ?? 0, revision));
      served.set(id, Math.max(served.get(id) ?? 0, revision));
      ownViews.delete(id);
      gone.add(id);
      history.forget(id);
      if (owner) owners.delete(id);
      jobs.push({ id, owner });
    }
    const next = library.entries.filter((entry) => !gone.has(entry.id));
    if (next.length !== library.entries.length) {
      library = { ...library, entries: next };
      void options.cache.save(library.entries).catch(() => undefined);
      emit();
    }
    await Promise.all(
      jobs.map(async ({ id, owner }) => {
        const savedIds = new Set<string>();
        try {
          if (owner) {
            for (const mid of await owner.settlePurgedOutbox()) savedIds.add(mid);
          }
          const extracted = extractStoredAuthored((await options.peekLocal?.(id)) ?? null);
          if (extracted) {
            await create(
              `${extracted.title} (conflicted copy)`,
              extracted.parent_id,
              "document",
              extracted.content.body,
              extracted.content.attachments,
            );
            options.notify?.(PURGED_COPY_NOTICE);
            for (const mid of extracted.ids) savedIds.add(mid);
          }
        } catch {
          return;
        }
        if (owner) await owner.dispose().catch(() => undefined);
        await (options.discardLocalIf
          ? options.discardLocalIf(
              id,
              (s) => !s || s.pending.every((m: Mutation) => savedIds.has(m.id)),
            )
          : options.discardLocal?.(id)
        )?.catch(() => undefined);
      }),
    );
  }
  async function create(
    title = "Untitled",
    parent_id: string | null = null,
    kind: DraftDocument["kind"] = "document",
    body = "",
    attachments: DraftDocument["attachments"] = [],
    extra?: { trashed?: boolean; source_session_id?: string | null },
  ): Promise<string> {
    const id = newDocumentId((id) => owners.has(id) || library.entries.some((entry) => entry.id === id));
    await document(id).change({
      type: "create",
      title,
      parent_id,
      kind,
      body,
      attachments,
      ...extra,
    });
    return id;
  }
  async function purge(targets: readonly PurgeDraftTarget[]): Promise<PurgedDraftReceipt[]> {
    assertActive();
    const purged = await requestPurgeDrafts(options.request, targets);
    assertActive();
    await evictPurged(purged);
    return purged;
  }
  async function dispose(): Promise<void> {
    stopped = true;
    listeners.clear();
    history.dispose();
    await Promise.all([...owners.values()].map((owner) => owner.dispose()));
  }
  function announce(value: unknown): void {
    if (stopped || value === null || typeof value !== "object") return;
    const purged: PurgedDraftReceipt[] = [];
    for (const entry of Object.values(value)) {
      const receipt = purgedAnnouncement(entry);
      if (receipt) {
        purged.push(receipt);
        continue;
      }
      let metadata: DraftDocument;
      try {
        metadata = decodeDraft({ ...(entry as object), body: "", attachments: [] });
      } catch {
        continue;
      }
      if (metadata.revision <= (purgedRevisions.get(metadata.id) ?? 0)) continue;
      mutationEpoch++;
      heard(metadata);
      updateIndex(metadata);
      const owner = owners.get(metadata.id);
      if (owner && !owner.revisionKnown(metadata.revision)) void owner.refresh();
    }
    if (purged.length > 0) void evictPurged(purged);
  }
  options.signal.addEventListener(
    "abort",
    () => {
      void dispose().catch(() => undefined);
    },
    { once: true },
  );
  return {
    document,
    // Read a mounted/previously loaded owner's optimistic view without
    // allocating or hydrating an owner merely to draw a picker preview.
    peekDocument: (id: string) => (stopped ? undefined : owners.get(id)?.get().document),
    create,
    purge,
    start,
    refresh,
    announce,
    historyIndex: history.historyIndex,
    historySnapshot: history.historySnapshot,
    prefetchHistory: history.prefetchHistory,
    dispose,
    get: () => library,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
