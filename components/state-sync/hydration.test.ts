import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  type ClientSnapshot,
  createClient,
  type Mutation,
  replicatedStore,
  snapshotPatch,
} from "./index.ts";

const mutators = {
  add: (value: number, amount: number): number => value + amount,
};

function mutation(id: string): Mutation {
  return { id, client: "previous", name: "add", args: 2 };
}

test("a failed hydration retries the read without forgetting confirmations or a live base", async () => {
  const failed = Promise.withResolvers<ClientSnapshot<number> | null>();
  const retry = Promise.withResolvers<ClientSnapshot<number> | null>();
  const sent: Mutation[] = [];
  const saved: ClientSnapshot<number>[] = [];
  let reads = 0;
  const store = replicatedStore({
    initial: 0,
    clientId: "current",
    mutators,
    send: (m) => sent.push(m),
    saveDebounceMs: 60_000,
    local: {
      load: () => (++reads === 1 ? failed.promise : retry.promise),
      save: async (next) => {
        saved.push(next);
      },
    },
  });
  try {
    const first = store.hydrate();
    assert.equal(store.hydrate(), first);
    store.applyPatch(snapshotPatch(2, 12, ["before-failure"]));
    failed.reject(new Error("temporary read failure"));
    await assert.rejects(first, /temporary read failure/);
    // This confirmation arrives between the failed and retried reads.
    store.confirm(["between-attempts"]);

    const second = store.hydrate();
    assert.notEqual(second, first);
    assert.equal(store.hydrate(), second);
    retry.resolve({
      base: { version: 1, value: 10 },
      pending: [mutation("before-failure"), mutation("between-attempts"), mutation("unsent")],
    });
    await second;
    assert.equal(store.version(), 2);
    assert.equal(store.get(), 14);
    assert.deepEqual(store.pending(), [mutation("unsent")]);
    assert.deepEqual(saved.at(-1), {
      base: { version: 2, value: 12 },
      pending: [mutation("unsent")],
    });
    const authored = await store.mutateDurably("add", 3, "new");
    assert.deepEqual(sent, [authored]);
    assert.deepEqual(saved.at(-1)?.pending, [mutation("unsent"), authored]);
    assert.equal(store.get(), 17);
    assert.equal(store.hydrate(), second);
    await store.hydrate();
    assert.equal(reads, 2);
  } finally {
    failed.resolve(null);
    retry.resolve(null);
    await store.dispose();
  }
});

test("a synchronous load failure still returns a shared rejected promise and can retry", async () => {
  let reads = 0;
  const client = createClient({
    initial: { version: 0, value: 0 },
    clientId: "current",
    mutators,
    local: {
      load: () => {
        if (++reads === 1) throw new Error("temporary read failure");
        return Promise.resolve(null);
      },
      save: () => Promise.resolve(),
    },
  });
  try {
    const first = client.hydrate();
    assert.equal(client.hydrate(), first);
    await assert.rejects(first, /temporary read failure/);
    const second = client.hydrate();
    await second;
    assert.equal(client.hydrate(), second);
    assert.equal(reads, 2);
    await client.mutateDurably("add", 4);
    assert.equal(client.view(), 4);
  } finally {
    await client.dispose();
  }
});
