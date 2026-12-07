import { afterEach, beforeEach, expect, test } from "bun:test";
// Initialize the shared runtime bridge as the product does before using its
// internal store slices.
import "../store";
import { type ClientSnapshot, type LocalPersistence, replicatedStore } from "@cowboy/state-sync";
import type { Attachment } from "../attachments";
import {
  COMMITTING_STALL_MS,
  CONNECTED_PENDING_STALL_MS,
  SENDING_STALL_MS,
} from "../localFirstDelivery";
import type { Inbound } from "../protocol";
import type { ReplicaDelivery } from "../replica";
import { addDraft, queuedToDraft } from "./queueActions";
import { handle } from "./inbound";
import {
  commitQueue,
  dispatchQueueMutation,
  durableQueue,
  mutateQueueDurably,
  reconcileStallWatchdogsForEverySession,
  restoreQueue,
} from "./queueCore";
import { applyQueuePatch, discardQueued, patchMessage, retryQueued } from "./queueRecovery";
import {
  clearOptTimers,
  optTimers,
  qClients,
  qFailure,
  qLiveGeneration,
  qRestores,
  qStatus,
  queuePreviews,
  replica,
  rt,
  stallTimers,
  suppressedInFlight,
} from "./state";
import { type QValue, type QueuedMessage, SEND_CHECK_MS, qMut } from "./types";

const image: Attachment = {
  id: "img-test",
  name: "image.png",
  mimeType: "image/png",
  isImage: true,
  block: { type: "image", data: "YWJj", mimeType: "image/png" },
};
const sessionId = "delivery-watchdog-test";
const cmid = "c-delivery-watchdog";
const empty = { queue: [], drafts: [], inFlight: [] };

function manualClock() {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realNow = Date.now;
  let now = 100_000;
  let sequence = 0;
  const timers = new Map<number, { due: number; run: () => void }>();
  Date.now = () => now;
  globalThis.setTimeout = ((run: (...args: unknown[]) => void, delay = 0, ...args: unknown[]) => {
    const id = ++sequence;
    timers.set(id, { due: now + delay, run: () => run(...args) });
    return id;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: unknown) => {
    timers.delete(Number(id));
  }) as typeof clearTimeout;
  return {
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const first = [...timers.entries()]
          .filter(([, timer]) => timer.due <= until)
          .sort(([, a], [, b]) => a.due - b.due)[0];
        if (first === undefined) break;
        const [id, timer] = first;
        timers.delete(id);
        now = timer.due;
        timer.run();
      }
      now = until;
    },
    restore() {
      Date.now = realNow;
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    },
  };
}

let clock: ReturnType<typeof manualClock>;
let sent: Inbound[];
let held: ReplicaDelivery | null;
let probes: string[];
let restoreFixture: () => void;
let allowSend: boolean;

function connected(value: boolean): void {
  rt.socket = value ? ({ readyState: WebSocket.OPEN } as WebSocket) : undefined;
  rt.socketReady = value;
  rt.socketReadyAt = Date.now();
  reconcileStallWatchdogsForEverySession();
}

beforeEach(() => {
  const original = {
    state: rt.state,
    presentedState: rt.presentedState,
    ops: rt.ops,
    socket: rt.socket,
    socketReady: rt.socketReady,
    socketReadyAt: rt.socketReadyAt,
    socketGeneration: rt.socketGeneration,
    visibleSince: rt.visibleSince,
    notifyScheduled: rt.notifyScheduled,
    notifyTimer: rt.notifyTimer,
    notifyFrame: rt.notifyFrame,
  };
  const originalSession = replica.session;
  clock = manualClock();
  sent = [];
  probes = [];
  held = null;
  allowSend = true;
  rt.notifyScheduled = false;
  rt.notifyTimer = undefined;
  rt.notifyFrame = 0;
  rt.ops = {
    ...rt.ops,
    publishSyncStatus: () => {},
    clearOptTimers,
    checkUnconfirmedDelivery: (_session: string, id: string) => {
      probes.push(id);
    },
    send: (command: Inbound) => {
      if (!rt.socketReady || !allowSend) return false;
      sent.push(command);
      return true;
    },
    patchMessage,
    durableQueue,
  };
  replica.session = (id) =>
    id === sessionId
      ? {
          ...originalSession(id),
          loadDelivery: () => Promise.resolve(held),
          saveDelivery: (delivery) => {
            held = delivery;
            return Promise.resolve();
          },
        }
      : originalSession(id);
  connected(true);
  rt.socketReadyAt -= SEND_CHECK_MS;
  rt.visibleSince = rt.socketReadyAt;
  restoreFixture = () => {
    Object.assign(rt, original);
    replica.session = originalSession;
    clock.restore();
  };
});

afterEach(() => {
  qClients.delete(sessionId);
  qRestores.delete(sessionId);
  qLiveGeneration.delete(sessionId);
  queuePreviews.delete(sessionId);
  for (const id of optTimers.keys()) {
    if (optTimers.get(id)?.session === sessionId) clearOptTimers(id);
  }
  for (const [id, entry] of stallTimers) {
    if (entry.session === sessionId) {
      clearTimeout(entry.timer);
      stallTimers.delete(id);
    }
  }
  rt.state = {
    ...rt.state,
    drafts: new Map(),
    queues: new Map(),
    optimisticMessages: new Map(),
  };
  // Let the reconciliation forget any status ownership this fixture created.
  commitQueue(sessionId);
  qStatus.delete(cmid);
  qFailure.delete(cmid);
  suppressedInFlight.delete(cmid);
  restoreFixture();
});

function queue(local?: LocalPersistence<ClientSnapshot<QValue>>) {
  const client = replicatedStore({
    clientId: sessionId,
    mutators: qMut,
    initial: empty as QValue,
    send: (mutation) => dispatchQueueMutation(sessionId, mutation),
    onChange: () => commitQueue(sessionId),
    ...(local !== undefined ? { local } : {}),
  });
  qClients.set(sessionId, client);
  return client;
}

const draft = (): QueuedMessage | undefined => rt.state.drafts.get(sessionId)?.[0];
const emptyPatch = (version: number): void => applyQueuePatch(sessionId, version, empty, [], true);

test("an unacknowledged image draft reaches failed, retries by the same id, and settles on its row receipt", async () => {
  const client = queue();
  await addDraft(sessionId, "Look at this image", [image], cmid);
  expect(draft()?.status).toBe("sending");
  expect(sent).toEqual([
    expect.objectContaining({
      type: "add_draft",
      cmid,
      content: [image.block, { type: "text", text: "Look at this image" }],
    }),
  ]);
  emptyPatch(1);
  clock.advance(SENDING_STALL_MS - 1);
  expect(draft()?.status).toBe("sending");
  clock.advance(1);
  expect(draft()).toEqual(
    expect.objectContaining({
      cmid,
      status: "failed",
      failure: expect.stringContaining("did not confirm"),
      attachments: [image],
    }),
  );
  expect(held).toEqual({ held: [cmid] });
  expect(probes).toEqual([cmid]);
  expect(optTimers.has(cmid)).toBe(false);
  client.resend();
  expect(sent).toHaveLength(1);

  retryQueued(sessionId, cmid);
  expect(draft()?.status).toBe("sending");
  expect(draft()?.failure).toBeUndefined();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  // The durable creation id in a snapshot is sufficient even when a
  // one-shot confirmed list was missed. No matching by text/attachment count.
  const command = sent[0] as Extract<Inbound, { type: "add_draft" }>;
  applyQueuePatch(
    sessionId,
    2,
    {
      queue: [],
      drafts: [{ id: "server-draft", cmid, text: command.text, content: command.content }],
    },
    [],
    true,
  );
  expect(draft()).toEqual(expect.objectContaining({ id: "server-draft", cmid }));
  expect(draft()?.status).toBeUndefined();
  expect(draft()?.failure).toBeUndefined();
  expect(client.pending()).toEqual([]);
  expect(qStatus.has(cmid)).toBe(false);
  expect(optTimers.has(cmid)).toBe(false);
  expect(stallTimers.has(cmid)).toBe(false);
  clock.advance(SENDING_STALL_MS * 2);
  expect(draft()?.status).toBeUndefined();
});

test("a sending row whose timer was lost across reconnect has one non-extending deadline", async () => {
  const client = queue();
  await addDraft(sessionId, "unconfirmed", [], cmid);
  clearOptTimers(cmid);
  connected(false);
  rt.socketGeneration += 1;
  connected(true);
  // Replay may have missed this already-sending row; reconciliation of the
  // empty server snapshot must adopt a deadline regardless of retransmission.
  emptyPatch(1);
  expect(draft()?.status).toBe("sending");
  expect(optTimers.get(cmid)?.fail).toBeDefined();
  const timer = optTimers.get(cmid)?.fail;
  for (let i = 0; i < 2; i++) {
    clock.advance(20_000);
    client.resend();
    emptyPatch(i + 2);
    expect(optTimers.get(cmid)?.fail).toBe(timer);
    expect(draft()?.status).toBe("sending");
  }
  clock.advance(20_000);
  expect(draft()?.status).toBe("failed");
  expect(draft()?.failure).toContain("did not confirm");
  await discardQueued(sessionId, cmid);
  expect(draft()).toBeUndefined();
  expect(client.pending()).toEqual([]);
  expect(held).toEqual({ held: [] });
});

test("a stalled initial restore is watched before pending() exists; discard revokes admission", async () => {
  const read = Promise.withResolvers<ClientSnapshot<QValue> | null>();
  const reading = Promise.withResolvers<void>();
  const client = queue({
    load: () => {
      reading.resolve();
      return read.promise;
    },
    save: () => Promise.resolve(),
  });
  const adding = addDraft(sessionId, "not yet durable", [image], cmid).then(
    () => "saved",
    () => "discarded",
  );
  await reading.promise;
  expect(client.pending()).toEqual([]);
  expect(draft()?.status).toBe("committing");
  clock.advance(COMMITTING_STALL_MS);
  expect(draft()?.status).toBe("failed");
  expect(draft()?.failure).toContain("saving on this device");
  // No new held record may overwrite the one that restore still owns.
  expect(held).toBeNull();
  retryQueued(sessionId, cmid);
  expect(draft()?.status).toBe("committing");
  expect(sent).toEqual([]);
  clock.advance(COMMITTING_STALL_MS);
  expect(draft()?.status).toBe("failed");
  await discardQueued(sessionId, cmid);
  expect(draft()).toBeUndefined();
  read.resolve(null);
  expect(await adding).toBe("discarded");
  expect(client.pending()).toEqual([]);
  expect(sent).toEqual([]);
});

test("a stalled IndexedDB mutation becomes escapable without allowing a premature or late send", async () => {
  const write = Promise.withResolvers<void>();
  const writing = Promise.withResolvers<void>();
  let blocked = true;
  const client = queue({
    load: () => Promise.resolve(null),
    save: () => {
      if (!blocked) return Promise.resolve();
      writing.resolve();
      return write.promise;
    },
  });
  const adding = addDraft(sessionId, "persist this", [image], cmid);
  await writing.promise;
  expect(client.pending()).toHaveLength(1);
  expect(draft()?.status).toBe("committing");
  clock.advance(COMMITTING_STALL_MS);
  expect(draft()?.status).toBe("failed");
  expect(draft()?.failure).toContain("saving on this device");
  expect(sent).toEqual([]);

  retryQueued(sessionId, cmid);
  client.resend();
  expect(draft()?.status).toBe("committing");
  expect(sent).toEqual([]);
  clock.advance(COMMITTING_STALL_MS);
  expect(draft()?.status).toBe("failed");

  // IndexedDB may eventually unblock; the callback cannot send behind the
  // user's failed row. The outbox still owns the full image and text.
  blocked = false;
  write.resolve();
  await adding;
  expect(draft()?.status).toBe("failed");
  expect(draft()?.attachments).toEqual([image]);
  expect(held).toEqual({ held: [cmid] });
  expect(sent).toEqual([]);
  retryQueued(sessionId, cmid);
  expect(sent).toHaveLength(1);
  expect(draft()?.status).toBe("sending");
});

test("an offline pending row waits without failure; a dropped connected replay has a bounded re-drive", async () => {
  const client = queue();
  connected(false);
  await addDraft(sessionId, "offline", [], cmid);
  expect(draft()?.status).toBe("pending");
  clock.advance(SENDING_STALL_MS * 3);
  expect(draft()?.status).toBe("pending");
  expect(stallTimers.has(cmid)).toBe(false);
  allowSend = false;
  connected(true);
  client.resend();
  clock.advance(CONNECTED_PENDING_STALL_MS);
  expect(draft()?.status).toBe("failed");
  expect(draft()?.failure).toContain("did not confirm");
  expect(held).toEqual({ held: [cmid] });
});

test("reload restores held decisions before replay; a late authoritative receipt clears the failure", async () => {
  const row: QueuedMessage = { id: `opt-${cmid}`, cmid, text: "held image", attachments: [image] };
  held = { held: [cmid] };
  const client = queue({
    load: () =>
      Promise.resolve({
        base: { version: 0, value: empty },
        pending: [{ id: cmid, client: sessionId, name: "addDraft", args: { row } }],
      }),
    save: () => Promise.resolve(),
  });
  await restoreQueue(sessionId);
  expect(draft()?.status).toBe("failed");
  expect(draft()?.failure).toContain("did not confirm");
  expect(sent).toEqual([]);
  applyQueuePatch(
    sessionId,
    1,
    { queue: [], drafts: [{ ...row, id: "confirmed", content: [image.block] }] },
    [cmid],
    true,
  );
  expect(client.pending()).toEqual([]);
  expect(draft()?.status).toBeUndefined();
  expect(draft()?.failure).toBeUndefined();
  expect(held).toEqual({ held: [] });
});

test("confirming an operation with a different row cmid does not leave its draft spinning", async () => {
  const client = queue();
  const row = { id: "server-row", cmid, text: "move to drafts", content: [] };
  applyQueuePatch(sessionId, 1, { queue: [row], drafts: [] }, [cmid], true);
  await queuedToDraft(sessionId, row.id);
  expect(draft()?.status).toBe("sending");
  const id = client.pending()[0]!.id;
  expect(id).not.toBe(cmid);
  applyQueuePatch(sessionId, 2, { queue: [], drafts: [row] }, [id], false);
  expect(client.pending()).toEqual([]);
  expect(draft()?.status).toBeUndefined();
  expect(qStatus.has(id)).toBe(false);
  expect(qStatus.has(cmid)).toBe(false);
  expect(optTimers.has(id)).toBe(false);
});

test("an addressed refusal ends the deadline immediately and retains its reason", async () => {
  const client = queue();
  await addDraft(sessionId, "refused", [image], cmid);
  handle({
    type: "command_result",
    session_id: sessionId,
    cmid,
    outcome: "rejected",
    message: "Draft could not be accepted",
  });
  expect(draft()?.status).toBe("failed");
  expect(draft()?.failure).toBe("Draft could not be accepted");
  expect(optTimers.has(cmid)).toBe(false);
  expect(stallTimers.has(cmid)).toBe(false);
  expect(held).toEqual({ held: [cmid] });
  clock.advance(SENDING_STALL_MS);
  client.resend();
  expect(sent).toHaveLength(1);
  await discardQueued(sessionId, cmid);
  expect(client.pending()).toEqual([]);
  expect(draft()).toBeUndefined();
});

test("a restore completing after its preview timed out admits a held row, not a transport frame", async () => {
  const read = Promise.withResolvers<ClientSnapshot<QValue> | null>();
  const reading = Promise.withResolvers<void>();
  const client = queue({
    load: () => {
      reading.resolve();
      return read.promise;
    },
    save: () => Promise.resolve(),
  });
  const adding = addDraft(sessionId, "late durable image", [image], cmid);
  await reading.promise;
  clock.advance(COMMITTING_STALL_MS);
  expect(draft()?.status).toBe("failed");
  read.resolve(null);
  await adding;
  expect(client.pending()).toHaveLength(1);
  expect(draft()?.status).toBe("failed");
  expect(sent).toEqual([]);
  expect(held).toEqual({ held: [cmid] });
  retryQueued(sessionId, cmid);
  expect(sent).toHaveLength(1);
  expect(draft()?.status).toBe("sending");
});

test("an older resync can confirm a mutation without overwriting the newer empty base", async () => {
  const client = queue();
  await addDraft(sessionId, "was saved then removed", [], cmid);
  emptyPatch(2);
  applyQueuePatch(
    sessionId,
    1,
    {
      queue: [],
      drafts: [{ id: "old-draft", cmid, text: "was saved then removed", content: [] }],
    },
    [cmid],
    true,
  );
  expect(client.version()).toBe(2);
  expect(client.pending()).toEqual([]);
  expect(draft()).toBeUndefined();
  expect(optTimers.has(cmid)).toBe(false);
});

test("a confirmed queue handoff gives the retained transcript bubble its own bounded deadline", async () => {
  const client = queue();
  const queued = { id: "server-row", cmid, text: "handoff", content: [] };
  applyQueuePatch(sessionId, 1, { queue: [queued], drafts: [] }, [cmid], true);
  const operation = "c-handoff";
  await mutateQueueDurably(
    sessionId,
    "sendQueued",
    {
      id: queued.id,
      row: { id: "opt-handoff", cmid, text: queued.text, attachments: [] },
    },
    operation,
  );
  const bubble = () => rt.state.optimisticMessages.get(sessionId)?.[0];
  expect(bubble()?.status).toBe("sending");
  expect(optTimers.get(operation)?.owner).toBe("mutation");
  emptyPatch(2);
  expect(client.pending()).toEqual([]);
  expect(optTimers.has(operation)).toBe(false);
  expect(optTimers.get(cmid)?.owner).toBe("echo");
  clock.advance(SENDING_STALL_MS);
  expect(bubble()?.status).toBe("failed");
  expect(bubble()?.failure).toContain("did not confirm");
});
