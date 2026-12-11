import { apiFetchJson } from "../api/httpClient";
import { deferredReceipt, type DeferredReceipt } from "../deferredReceipt";
import { type Mutation, replicatedStore, snapshotPatch } from "@cowboy/state-sync";
import {
  decodeDraft,
  type DraftChange,
  type DraftContent,
  draftContent,
  type DraftDocument,
  type DraftMutationArgs,
  type DraftSnapshotSummary,
  draftMutators,
  expectedRevision,
  mergeDraftContent,
  sameDraftContent,
} from "./model";
import {
  type DraftDocumentSnapshot,
  DraftMergeError,
  type RepositoryOptions,
} from "./repositoryHistory";
import { hasPendingAuthored, PURGED_COPY_NOTICE } from "./repositoryPurge";

/** Automatic rebases per drain; a server that keeps refusing is a bug, not
 * a race, and falls back to the recoverable conflict state. */
const MAX_REBASES = 8;

export interface DraftOwnerHost {
  readonly options: RepositoryOptions;
  isStopped(): boolean;
  assertActive(): void;
  bumpMutationEpoch(): void;
  saveLibraryCache(): void;
  updateIndex(document: DraftDocument | null, base?: number, intent?: boolean): void;
  historyIndex(id: string): Promise<DraftSnapshotSummary[]>;
  historySnapshot(id: string, revision: number): Promise<DraftDocument>;
  create(
    title?: string,
    parentId?: string | null,
    kind?: DraftDocument["kind"],
    body?: string,
    attachments?: DraftDocument["attachments"],
  ): Promise<string>;
  evictPurged(receipts: ReadonlyArray<{ id: string; revision: number }>): Promise<void>;
}

type DraftReplica = ReturnType<typeof replicatedStore<DraftDocument | null, typeof draftMutators>>;

interface OwnerCore {
  readonly id: string;
  readonly host: DraftOwnerHost;
  readonly replica: DraftReplica;
  readonly subscribers: Set<() => void>;
  readonly deliverable: Map<string, Mutation>;
  readonly fresh: Set<string>;
  /** Only the compact rename transaction waits for its exact metadata write.
   * Body/title typing still uses the editor's existing durable-local contract. */
  readonly renameReceipts: Map<string, DeferredReceipt>;
  snapshot: DraftDocumentSnapshot;
  hydrated: Promise<void> | undefined;
  fetching: Promise<void> | undefined;
  draining: boolean;
  sealed: boolean;
  settling: boolean;
  rejected: boolean;
  held: { id: string; error: string } | null;
}

function reindexOwner(core: OwnerCore): void {
  core.host.updateIndex(
    core.snapshot.document,
    core.replica.baseValue()?.revision ?? 0,
    core.replica
      .pending()
      .some((m) => !["write", "create"].includes((m.args as DraftMutationArgs).change.type)),
  );
}

function publishOwner(core: OwnerCore, patch: Partial<DraftDocumentSnapshot> = {}): void {
  if (core.host.isStopped() || core.sealed) return;
  core.snapshot = { ...core.snapshot, document: core.replica.get(), ...patch };
  reindexOwner(core);
  for (const subscriber of core.subscribers) subscriber();
}

function restPhase(core: OwnerCore): Pick<DraftDocumentSnapshot, "phase" | "error"> {
  return core.held
    ? { phase: "error", error: core.held.error }
    : { phase: core.replica.pending().length ? "local" : "saved", error: null };
}

function hydrateOwner(core: OwnerCore): Promise<void> {
  return (core.hydrated ??= core.replica.hydrate().then(() => {
    core.host.assertActive();
    publishOwner(core, { phase: core.replica.pending().length ? "local" : "saved" });
    core.replica.resend();
  }));
}

async function historicAncestor(
  core: OwnerCore,
  bodyRevision: number,
): Promise<DraftContent | null> {
  try {
    const match = (await core.host.historyIndex(core.id)).find(
      (entry) => entry.body_revision === bodyRevision,
    );
    if (match) return draftContent(await core.host.historySnapshot(core.id, match.revision));
  } catch {
    // No ancestor: the local branch is preserved as a copy instead.
  }
  return null;
}

async function preserveCopy(
  core: OwnerCore,
  ours: DraftContent,
  notice = "This draft was edited on two devices. Your version was kept as a copy.",
): Promise<void> {
  if (!ours.body.trim() && ours.attachments.length === 0) return;
  const view = core.replica.get();
  await core.host.create(
    `${view?.title ?? "Untitled"} (conflicted copy)`,
    view?.parent_id ?? null,
    "document",
    ours.body,
    ours.attachments,
  );
  core.host.options.notify?.(notice);
}

async function settlePurgedOwnerOutbox(core: OwnerCore): Promise<ReadonlySet<string>> {
  const retired = new Set<string>();
  for (;;) {
    const pending = core.replica.pending();
    if (pending.length === 0) return retired;
    const ids = pending.map((m) => m.id);
    const view = core.replica.get();
    if (view && hasPendingAuthored(pending)) {
      await preserveCopy(core, draftContent(view), PURGED_COPY_NOTICE);
    }
    await core.replica.confirmDurably(ids);
    for (const mid of ids) {
      core.deliverable.delete(mid);
      core.fresh.delete(mid);
      core.renameReceipts.get(mid)?.reject(new Error("This draft no longer exists"));
      core.renameReceipts.delete(mid);
      retired.add(mid);
    }
  }
}

async function rebaseOwnerMutation(
  core: OwnerCore,
  mutation: Mutation,
  remote: DraftDocument | null,
): Promise<void> {
  const args = mutation.args as DraftMutationArgs;
  const { change } = args;
  const ancestor =
    change.type === "write"
      ? (args.base ?? (await historicAncestor(core, args.expected_revision)))
      : null;
  let kept: DraftContent | null = null;
  for (;;) {
    const view = core.replica.get();
    let superseded = [mutation.id];
    let replacement: { change: DraftChange; expected: number; base?: DraftContent } | null = null;
    let lost: DraftContent | null = null;
    switch (change.type) {
      case "create":
      case "write": {
        superseded = core.replica
          .pending()
          .filter((m) => {
            const type = (m.args as DraftMutationArgs).change.type;
            return type === "write" || type === "create";
          })
          .map((m) => m.id);
        const ours = view
          ? draftContent(view)
          : draftContent(change.type === "create" ? change : { body: "", attachments: [] });
        const theirs = remote && !remote.deleted ? draftContent(remote) : null;
        if (theirs && sameDraftContent(ours, theirs)) break;
        const merged = theirs && ancestor ? mergeDraftContent(ancestor, ours, theirs) : null;
        if (!merged || !theirs || !remote) {
          lost = ours;
        } else if (!sameDraftContent(merged, theirs)) {
          replacement = {
            change: { type: "write", ...merged },
            expected: remote.body_revision,
            base: theirs,
          };
        }
        break;
      }
      case "rename":
        if (remote && !remote.deleted && remote.title !== change.title) {
          replacement = { change, expected: remote.metadata_revision };
        }
        break;
      case "move":
        if (remote && !remote.deleted && remote.parent_id !== change.parent_id) {
          replacement = { change, expected: remote.metadata_revision };
        }
        break;
      case "trash":
      case "restore":
        if (remote && remote.deleted !== (change.type === "trash")) {
          replacement = { change, expected: remote.revision };
        }
        break;
    }
    if (lost && !(kept && sameDraftContent(kept, lost))) {
      await preserveCopy(core, lost);
      kept = lost;
      if (core.replica.get() !== view) continue;
    }
    core.settling = true;
    try {
      core.replica.confirm(superseded);
      for (const mid of superseded) {
        core.deliverable.delete(mid);
        core.fresh.delete(mid);
      }
      core.replica.applyPatch(snapshotPatch(remote?.revision ?? 0, remote, []), { force: true });
      const receipt = core.renameReceipts.get(mutation.id);
      core.renameReceipts.delete(mutation.id);
      if (replacement) {
        const operation = crypto.randomUUID();
        if (receipt) core.renameReceipts.set(operation, receipt);
        if (replacement.change.type === "write") core.fresh.add(operation);
        core.replica.mutate(
          "change",
          {
            document_id: core.id,
            expected_revision: replacement.expected,
            change: replacement.change,
            authored_at_ms: Date.now(),
            ...(replacement.base ? { base: replacement.base } : {}),
          },
          operation,
        );
      } else if (receipt) {
        if (remote && !remote.deleted) receipt.resolve();
        else receipt.reject(new Error("This draft no longer exists"));
      }
    } finally {
      core.settling = false;
    }
    break;
  }
  await core.replica.flush();
}

async function foldOwnerWrites(core: OwnerCore, writes: readonly Mutation[]): Promise<void> {
  const first = writes[0]!.args as DraftMutationArgs;
  const last = writes.at(-1)!.args as DraftMutationArgs;
  const operation = crypto.randomUUID();
  core.settling = true;
  try {
    core.replica.confirm(writes.map((m) => m.id));
    for (const m of writes) {
      core.deliverable.delete(m.id);
      core.fresh.delete(m.id);
    }
    core.fresh.add(operation);
    core.replica.mutate(
      "change",
      {
        document_id: core.id,
        expected_revision: first.expected_revision,
        change: last.change,
        authored_at_ms: last.authored_at_ms,
        ...(first.base ? { base: first.base } : {}),
      },
      operation,
    );
  } finally {
    core.settling = false;
  }
  await core.replica.flush();
}

/** A definite refusal retires only this metadata operation. Never discard
 * the body's edits, another rename, or an uncertain (network/5xx) write. */
async function refuseOwnerRename(core: OwnerCore, id: string, message: string, remote?: DraftDocument | null) {
  await core.replica.confirmDurably([id]);
  core.deliverable.delete(id);
  if (remote !== undefined)
    core.replica.applyPatch(snapshotPatch(remote?.revision ?? 0, remote, []), { force: true });
  publishOwner(core, restPhase(core));
  core.renameReceipts.get(id)?.reject(new Error(message));
  core.renameReceipts.delete(id);
}

async function handleOwnerConflict(
  core: OwnerCore,
  mutation: Mutation,
  args: DraftMutationArgs,
  detail: { error?: string; current?: unknown },
  rebases: { count: number },
): Promise<"continue" | "break"> {
  const remote = detail.current ? decodeDraft(detail.current) : null;
  if (rebases.count < MAX_REBASES) {
    await rebaseOwnerMutation(core, mutation, remote);
    rebases.count++;
    publishOwner(core, { ...restPhase(core), remote: null });
    return "continue";
  }
  if (core.renameReceipts.has(mutation.id)) {
    await refuseOwnerRename(core, mutation.id, detail.error ?? "The draft changed elsewhere", remote);
    return "continue";
  }
  if (["move", "trash", "restore"].includes(args.change.type)) {
    await core.replica.confirmDurably([mutation.id]);
    core.deliverable.delete(mutation.id);
    core.replica.applyPatch(snapshotPatch(remote?.revision ?? 0, remote, []), { force: true });
    publishOwner(core, {
      phase: "error",
      error: "The draft changed elsewhere. This location change was not applied.",
      remote,
    });
  } else {
    publishOwner(core, {
      phase: "conflict",
      error: detail.error ?? "Draft changed elsewhere",
      remote,
    });
  }
  return "break";
}

async function handleFailedDrainResponse(
  core: OwnerCore,
  mutation: Mutation,
  args: DraftMutationArgs,
  response: Response,
  result: unknown,
  rebases: { count: number },
): Promise<"continue" | "break"> {
  const detail = (result !== null && typeof result === "object" ? result : {}) as {
    error?: string;
    current?: unknown;
  };
  if (response.status === 410) {
    const pRev =
      typeof (detail as { revision?: unknown }).revision === "number"
        ? (detail as { revision: number }).revision
        : Number.MAX_SAFE_INTEGER;
    if ((core.replica.baseValue()?.revision ?? 0) >= pRev) {
      await core.replica.confirmDurably([mutation.id]);
      core.deliverable.delete(mutation.id);
      core.renameReceipts.get(mutation.id)?.reject(new Error("This draft no longer exists"));
      core.renameReceipts.delete(mutation.id);
      publishOwner(core, restPhase(core));
      return "continue";
    }
    await settlePurgedOwnerOutbox(core);
    void core.host.evictPurged([{ id: core.id, revision: pRev }]);
    return "break";
  }
  if (response.status === 409 && "current" in detail)
    return handleOwnerConflict(core, mutation, args, detail, rebases);
  const error =
    detail.error ??
    (response.status === 413
      ? "This draft is too large to sync. Remove an attachment."
      : "Draft could not sync");
  if (response.status < 500 && core.renameReceipts.has(mutation.id)) {
    await refuseOwnerRename(core, mutation.id, error);
    return "continue";
  }
  if (response.status < 500 && args.change.type === "write") {
    core.fresh.add(mutation.id);
    core.held = { id: mutation.id, error };
    publishOwner(core, restPhase(core));
    return "continue";
  }
  if (
    response.status >= 400 &&
    response.status < 500 &&
    ["move", "trash", "restore"].includes(args.change.type)
  ) {
    await core.replica.confirmDurably([mutation.id]);
    core.deliverable.delete(mutation.id);
    publishOwner(core, { phase: "error", error });
    return "break";
  }
  core.rejected = response.status < 500;
  publishOwner(core, { phase: core.rejected ? "error" : "local", error });
  return "break";
}

async function drainOwnerOutbox(core: OwnerCore): Promise<void> {
  if (core.draining || core.host.isStopped() || core.sealed || core.snapshot.phase === "conflict") {
    return;
  }
  core.draining = true;
  const rebases = { count: 0 };
  try {
    for (;;) {
      if (core.held && !core.replica.pending().some((m) => m.id === core.held?.id)) {
        core.held = null;
      }
      const mutation = core.replica
        .pending()
        .find((m) => core.deliverable.has(m.id) && m.id !== core.held?.id);
      if (!mutation || core.host.isStopped() || core.sealed) break;
      const writes = core.replica.pending().filter((m) => core.fresh.has(m.id));
      if (writes.length > 1 && writes.every((m) => core.deliverable.has(m.id))) {
        await foldOwnerWrites(core, writes);
        continue;
      }
      const args = mutation.args as DraftMutationArgs;
      core.fresh.delete(mutation.id);
      publishOwner(core, { phase: "saving", error: null });
      let response: Response;
      try {
        response = await core.host.options.request("/api/drafts/mutations", {
          expectedStatuses: [409, 410, 428],
          method: "POST",
          body: JSON.stringify({
            operation_id: mutation.id,
            document_id: core.id,
            expected_revision: args.expected_revision,
            change: args.change,
          }),
        });
      } catch (error) {
        publishOwner(core, {
          phase: "local",
          error: error instanceof Error ? error.message : "Waiting for connection",
        });
        break;
      }
      if (core.host.isStopped() || core.sealed) break;
      const result: unknown = await apiFetchJson(response).catch(() => null);
      if (!response.ok) {
        const next = await handleFailedDrainResponse(
          core,
          mutation,
          args,
          response,
          result,
          rebases,
        );
        if (next === "continue") continue;
        break;
      }
      const document = decodeDraft(result);
      if (document.id !== core.id) throw new Error("Draft response changed identity");
      core.host.bumpMutationEpoch();
      core.replica.applyPatch(snapshotPatch(document.revision, document, [mutation.id]));
      await core.replica.flush();
      core.deliverable.delete(mutation.id);
      publishOwner(core, restPhase(core));
      core.renameReceipts.get(mutation.id)?.resolve();
      core.renameReceipts.delete(mutation.id);
      core.host.saveLibraryCache();
    }
  } catch (error) {
    publishOwner(core, {
      phase: "error",
      error: error instanceof Error ? error.message : "Draft persistence failed",
    });
  } finally {
    core.draining = false;
  }
}

async function refreshOwnerDocument(core: OwnerCore): Promise<void> {
  if (core.fetching) return core.fetching;
  core.fetching = (async () => {
    await hydrateOwner(core);
    try {
      const response = await core.host.options.request(
        `/api/drafts/${encodeURIComponent(core.id)}`,
      );
      if (response.status === 404 && core.replica.get()) return;
      if (!response.ok) {
        throw new Error(response.status === 404 ? "Draft not found" : "Could not refresh draft");
      }
      const document = decodeDraft(await apiFetchJson(response));
      core.host.assertActive();
      if (document.id !== core.id) {
        throw new Error("Draft response changed identity");
      }
      core.replica.applyPatch(snapshotPatch(document.revision, document, []));
      publishOwner(core, {
        phase:
          core.snapshot.phase === "conflict"
            ? "conflict"
            : core.replica.pending().length
              ? "local"
              : "saved",
        error: core.snapshot.phase === "conflict" ? core.snapshot.error : null,
      });
    } catch (error) {
      if (!core.replica.get()) {
        publishOwner(core, {
          phase: "error",
          error: error instanceof Error ? error.message : "Draft unavailable",
        });
      }
    }
  })().finally(() => {
    core.fetching = undefined;
  });
  return core.fetching;
}

async function changeOwnerDocument(
  core: OwnerCore,
  change: DraftChange,
  expected?: number,
  base?: DraftContent,
  operation = crypto.randomUUID(),
): Promise<void> {
  await hydrateOwner(core);
  core.host.assertActive();
  if (change.type !== "create" && !core.replica.get()) await refreshOwnerDocument(core);
  const view = core.replica.get();
  let ancestor: DraftContent | undefined;
  if (change.type === "write" && view && (base || expected === undefined)) {
    ancestor = draftContent(view);
    if (base && !sameDraftContent(base, ancestor)) {
      const merged = mergeDraftContent(base, change, ancestor);
      if (!merged) throw new DraftMergeError();
      change = { type: "write", ...merged };
    }
    expected = view.body_revision;
  }
  const args: DraftMutationArgs = {
    document_id: core.id,
    expected_revision: expected ?? expectedRevision(view, change),
    change,
    authored_at_ms: Date.now(),
    ...(ancestor ? { base: ancestor } : {}),
  };
  if (change.type === "write") core.fresh.add(operation);
  core.host.bumpMutationEpoch();
  try {
    await core.replica.mutateDurably("change", args, operation);
    core.host.assertActive();
  } catch (error) {
    core.fresh.delete(operation);
    publishOwner(core, {
      phase: "error",
      error: "Could not save on this device. Keep this editor open and export your text.",
    });
    throw error;
  }
}

export function createDraftOwner(id: string, host: DraftOwnerHost) {
  const core: OwnerCore = {
    id,
    host,
    replica: null as unknown as DraftReplica,
    subscribers: new Set<() => void>(),
    deliverable: new Map<string, Mutation>(),
    fresh: new Set<string>(),
    renameReceipts: new Map(),
    snapshot: { document: null, phase: "loading", error: null, remote: null },
    hydrated: undefined,
    fetching: undefined,
    draining: false,
    sealed: false,
    settling: false,
    rejected: false,
    held: null,
  };
  (core as { replica: DraftReplica }).replica = replicatedStore<
    DraftDocument | null,
    typeof draftMutators
  >({
    clientId: `draft-${crypto.randomUUID()}`,
    initial: null,
    mutators: draftMutators,
    local: host.options.persistence(id),
    send: (mutation) => {
      core.deliverable.set(mutation.id, mutation);
      core.rejected = false;
      void drainOwnerOutbox(core);
    },
    onChange: () => {
      if (!core.settling) publishOwner(core);
    },
  });

  async function retry(): Promise<void> {
    await hydrateOwner(core);
    core.held = null;
    if (core.snapshot.phase !== "conflict") {
      publishOwner(core, {
        phase: core.replica.pending().length ? "local" : "saved",
        error: null,
      });
      core.replica.resend();
    }
  }

  return {
    get: () => core.snapshot,
    subscribe: (listener: () => void) => {
      core.subscribers.add(listener);
      return () => {
        core.subscribers.delete(listener);
      };
    },
    hydrate: () => hydrateOwner(core),
    refresh: () => refreshOwnerDocument(core),
    reindex: () => reindexOwner(core),
    change: (change: DraftChange, expected?: number, base?: DraftContent) =>
      changeOwnerDocument(core, change, expected, base),
    rename: async (title: string): Promise<void> => {
      await hydrateOwner(core);
      if (core.snapshot.phase === "conflict") throw new Error("Resolve the draft conflict before renaming");
      const operation = crypto.randomUUID();
      const receipt = deferredReceipt();
      core.renameReceipts.set(operation, receipt);
      void changeOwnerDocument(core, { type: "rename", title }, undefined, undefined, operation).catch((error) => {
        core.renameReceipts.delete(operation);
        receipt.reject(error);
      });
      return receipt.promise;
    },
    whenSynced: (): Promise<void> =>
      new Promise((resolve, reject) => {
        const finish = (error?: Error): void => {
          clearTimeout(timer);
          core.subscribers.delete(check);
          host.options.signal.removeEventListener("abort", abort);
          if (error) reject(error);
          else resolve();
        };
        const check = (): void => {
          if (core.snapshot.phase === "saved" && core.replica.pending().length === 0) finish();
          else if (core.snapshot.phase === "error" || core.snapshot.phase === "conflict")
            finish(new Error(core.snapshot.error ?? "Draft could not sync"));
        };
        const abort = (): void => finish(new Error("Draft account was closed"));
        const timer = setTimeout(
          () =>
            finish(
              new Error(
                "Saved on this device; still waiting for the server. The source has been kept.",
              ),
            ),
          12000,
        );
        core.subscribers.add(check);
        host.options.signal.addEventListener("abort", abort, { once: true });
        check();
      }),
    retry,
    resume: async () => {
      if (core.rejected) return;
      if (!core.held) return retry();
      await hydrateOwner(core);
      core.replica.resend();
    },
    useRemote: async () => {
      await hydrateOwner(core);
      if (core.draining) throw new Error("Wait for the current save to finish");
      await core.replica.confirmDurably(core.replica.pending().map((m) => m.id));
      core.deliverable.clear();
      core.fresh.clear();
      core.held = null;
      const remote = core.snapshot.remote;
      core.replica.applyPatch(snapshotPatch(remote?.revision ?? 0, remote, []), { force: true });
      await core.replica.flush();
      publishOwner(core, { phase: "saved", remote: null, error: null });
      await refreshOwnerDocument(core);
    },
    revisionKnown: (revision: number): boolean =>
      (core.replica.baseValue()?.revision ?? 0) >= revision,
    knownRevision: (): number => core.replica.baseValue()?.revision ?? 0,
    isCleanServerDoc: (): boolean =>
      core.replica.pending().length === 0 && core.replica.baseValue() !== null,
    settlePurgedOutbox: () => settlePurgedOwnerOutbox(core),
    dispose: async () => {
      core.sealed = true;
      for (const receipt of core.renameReceipts.values()) receipt.reject(new Error("Draft owner closed"));
      core.renameReceipts.clear();
      core.subscribers.clear();
      await core.replica.dispose();
    },
  };
}
