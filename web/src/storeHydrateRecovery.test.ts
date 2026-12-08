import { test } from "bun:test";
import {
  type ClientSnapshot,
  type Mutation,
  replicatedStore,
  snapshotPatch,
} from "@cowboy/state-sync";
import { IdbPersistenceError } from "@cowboy/state-sync-idb";
import { assertEquals, assertRejects } from "../../tools/test-assert.ts";
import { FakeIndexedDb } from "./idbPersistence.fixture.ts";
import { createProductSyncDatabase, type SyncDataset } from "./productSyncDatabase.ts";

const dataset: SyncDataset = {
  schema: "dravengarden.cowboy.product-sync-dataset/v1",
  dataset_id: `dataset-${"a".repeat(64)}`,
  user_id: "user-1",
  database_version: 2,
  outbox_contract: "atomic-delta-v1",
};
const scope = { kind: "service", state: "title" } as const;
const key = `cowboy:dataset:${dataset.dataset_id}:service:title`;
const mutators = {
  rename: (value: Record<string, string>, args: { id: string; title: string }) => ({
    ...value,
    [args.id]: args.title,
  }),
};
function rename(id: string): Mutation {
  return {
    id,
    client: "previous",
    name: "rename",
    args: { id, title: "Restored title" },
  };
}

test("a principal-less read can be retried on the same product outbox after binding", async () => {
  const factory = new FakeIndexedDb();
  let principal: string | undefined;
  const database = createProductSyncDatabase(
    () => principal,
    async () => dataset,
    { factory },
  );
  const cached: ClientSnapshot<Record<string, string>> = {
    base: { version: 1, value: {} },
    pending: [rename("old")],
  };
  factory.data.set(key, cached);
  const sent: Mutation[] = [];
  const store = replicatedStore({
    initial: {},
    clientId: "current",
    mutators,
    local: database.outbox<Record<string, string>>(scope),
    send: (m) => sent.push(m),
  });
  try {
    await assertRejects(
      () => store.hydrate(),
      Error,
      "Product dataset requires an authenticated principal",
    );
    assertEquals(factory.requests.length, 0);
    assertEquals(factory.data.get(key), cached);
    principal = dataset.user_id;
    await store.hydrate();
    const saved = await store.mutateDurably(
      "rename",
      { id: "new", title: "New title" },
      "authored",
    );
    assertEquals(store.get(), { old: "Restored title", new: "New title" });
    assertEquals(sent, [saved]);
    assertEquals(factory.data.get(key), { base: cached.base, pending: [rename("old"), saved] });
  } finally {
    await store.dispose();
    await database.dispose();
  }
});

test("a failed hydration correction retries the write without adopting the product delta baseline twice", async () => {
  const factory = new FakeIndexedDb();
  const database = createProductSyncDatabase(
    () => dataset.user_id,
    async () => dataset,
    { factory },
  );
  const cached: ClientSnapshot<Record<string, string>> = {
    base: { version: 1, value: {} },
    pending: [rename("old"), rename("later"), rename("unsent")],
  };
  factory.data.set(key, cached);
  const local = database.outbox<Record<string, string>>(scope);
  let writes = 0;
  let reads = 0;
  const sent: Mutation[] = [];
  const store = replicatedStore({
    initial: {},
    clientId: "current",
    mutators,
    send: (m) => sent.push(m),
    saveDebounceMs: 60_000,
    local: {
      ...local,
      load: () => {
        reads += 1;
        return local.load();
      },
      save: (value) =>
        ++writes === 1
          ? Promise.reject(new IdbPersistenceError("transaction_aborted"))
          : local.save(value),
    },
  });
  try {
    store.confirm(["old"]);
    await assertRejects(() => store.hydrate(), IdbPersistenceError, "transaction_aborted");
    assertEquals(factory.data.get(key), cached);
    // The live socket may advance the base and confirm another row while the
    // hydration write remains failed. Retry the current snapshot, not stale data.
    const live = { old: "Confirmed title", later: "Later title" };
    store.applyPatch(snapshotPatch(2, live, ["later"]));
    await store.hydrate();
    assertEquals(reads, 1);
    assertEquals(store.pending(), [rename("unsent")]);
    assertEquals(factory.data.get(key), {
      base: { version: 2, value: live },
      pending: [rename("unsent")],
    });
    const saved = await store.mutateDurably(
      "rename",
      { id: "new", title: "New title" },
      "authored",
    );
    assertEquals(sent, [saved]);
    assertEquals(factory.data.get(key), {
      base: { version: 2, value: live },
      pending: [rename("unsent"), saved],
    });
  } finally {
    await store.dispose();
    await database.dispose();
  }
});

test("startup restores the opened queue immediately, then only discovered recovery queues", async () => {
  await import("./store");
  const { hydrateCachedQueues } = await import("./store/queueCore");
  const { rt } = await import("./store/state");
  const previous = rt.openedSessionId;
  rt.openedSessionId = "active";
  const scan = Promise.withResolvers<string[]>();
  const restored: string[] = [];
  try {
    const hydration = hydrateCachedQueues(async (id) => { restored.push(id); }, () => scan.promise);
    assertEquals(restored, ["active"]);
    scan.resolve(["pending", "active", "draft", "held"]);
    await hydration;
    assertEquals(restored, ["active", "pending", "draft", "held"]);
  } finally {
    rt.openedSessionId = previous;
  }
});

test("foreground bootstrap reuses live prefetch only while its generation, epoch and draft source are valid", async () => {
  await import("./store");
  const { hydrateSession } = await import("./store/history");
  const { rt, recentHydrations, transcriptEpoch, snapshotGapFills, sessionHydrationRetryTimers } = await import("./store/state");
  const id = "fresh-prefetch-regression";
  const prior = { state: rt.state, socketReady: rt.socketReady, socketGeneration: rt.socketGeneration,
    fetch: globalThis.fetch, apply: rt.ops.applyBootstrapMessage, needs: rt.ops.needsDraftSource };
  let requests = 0;
  let needsDraft = false;
  try {
    rt.socketReady = true;
    rt.state = { ...rt.state, connected: true, hydrated: new Set([id]),
      transcriptSources: new Map([[id, { source: "live", syncedAt: Date.now() }]]) };
    rt.ops.applyBootstrapMessage = () => {};
    rt.ops.needsDraftSource = () => needsDraft;
    globalThis.fetch = (async () => {
      requests++;
      return Response.json({ messages: [{ type: "snapshot", session_id: id }] });
    }) as typeof fetch;
    const foreground = () => hydrateSession(id, false, 0, false, true);
    await hydrateSession(id);
    await foreground();
    assertEquals(requests, 1);
    rt.socketGeneration++;
    await foreground();
    assertEquals(requests, 2);
    transcriptEpoch.set(id, 1);
    await foreground();
    assertEquals(requests, 3);
    recentHydrations.get(id)!.at -= 16_000;
    await foreground();
    assertEquals(requests, 4);
    snapshotGapFills.set(id, 1);
    await foreground();
    assertEquals(requests, 5);
    await hydrateSession(id, true);
    assertEquals(requests, 6);
    needsDraft = true;
    await foreground();
    assertEquals(requests, 7);
  } finally {
    rt.state = prior.state;
    rt.socketReady = prior.socketReady;
    rt.socketGeneration = prior.socketGeneration;
    globalThis.fetch = prior.fetch;
    rt.ops.applyBootstrapMessage = prior.apply;
    rt.ops.needsDraftSource = prior.needs;
    recentHydrations.delete(id);
    transcriptEpoch.delete(id);
    snapshotGapFills.delete(id);
    clearTimeout(sessionHydrationRetryTimers.get(id));
    sessionHydrationRetryTimers.delete(id);
  }
});
