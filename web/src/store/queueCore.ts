import { deliveryDiagnostic, deliveryDispatch, observeMutation } from "../deliveryUiTelemetry";
import { actionErrorMessage } from "../actionErrorMessage";
import { cachedDeliveryOptions } from "../deliveryPolicy";
import { durableDeliveryAttempt, sendAfterDurableSnapshot } from "../durableDelivery.ts";
import { type DeliveryStatus, FROZEN_TIMER_SLACK_MS, deliveryDeadlineDeferred, deliveryStallMs, hasRecoveryDraftForSend, lateEchoRetiresRecoveryDraft, recoveredSendId, recoveryDraftCmid, recoveryDraftMatchesEcho, statusAfterExplicitSend, unconfirmedSendDisposition } from "../localFirstDelivery.ts";
import { reportClientLog } from "../observability";
import { parkStaleEditOnce } from "../pendingEditRecovery";
import { productSyncDatabase as syncDatabase } from "../productSyncDatabase";
import { type Envelope, type Inbound } from "../protocol";
import { buildQueueMutationCommand } from "../queueMutationCommand";
import { QUEUE_TRANSITION_MUTATORS, emptyQueueValue } from "../queueMutators.ts";
import { promptEchoText, rememberSendImagePreviews } from "../sendImagePreviews";
import { sessionActionSnapshot } from "../sessionActionWait";
import { isTurnActivityUpdate } from "../turnWaiting.ts";
import { type ArgsOf, type ReplicatedStore, replicatedStore, snapshotPatch } from "@cowboy/state-sync";
import { CHAT_CREATION_MUTATORS, DELIVERY_RECHECK_MS, type QValue, type QueuedMessage, SEND_CHECK_MS, SEND_TIMEOUT_MS, SILENT_QUEUE_MUTATORS, contentOf, qMut } from "./types";
import { draftDispatches, holdStorePresentation, isConnected, notify, olderFailedByNewCmid, optTimers, parkedSends, qClients, qFailure, qRestores, qStatus, queuePreviews, recoveringFailedSends, recoveryAfterPrompt, retiringRecoveryDrafts, rt, setInteractiveState, setState, stallTimers, suppressedInFlight, syncBase } from "./state";
import { forgetSettledHeld, persistHeld, queueOutboxPersistence, reportSyncStorageFailure, restoreHeld } from "./replica";
import { hydrateSession } from "./history";

export function forgetDeliveryFailure(...ids: readonly (string | undefined)[]): void {
  for (const id of ids) {
    if (id !== undefined) qFailure.delete(id);
  }
}

/** Project the local delivery status onto a row, with the Hub's reason when it
 * refused the row for good. A row that is retried or confirmed loses the stale
 * reason instead of carrying it into its next timeout. */
export function withDelivery(row: QueuedMessage, status: DeliveryStatus): QueuedMessage {
  const failure = status === "failed" && row.cmid !== undefined
    ? qFailure.get(row.cmid)
    : undefined;
  if (failure !== undefined) return { ...row, status, failure };
  if (row.failure === undefined) return { ...row, status };
  const next = { ...row, status };
  delete next.failure;
  return next;
}

/** A prompt whose session was deleted has no surface left to show it on. Park
 * its content in the session the user is looking at, then retire the orphan. */
export async function rescueOrphanedDelivery(
  orphanSessionId: string,
  mutation: { id: string; args: unknown },
): Promise<void> {
  const row = (mutation.args as { row?: QueuedMessage }).row;
  const home = rt.openedSessionId;
  try {
    if (
      row !== undefined && home !== undefined && home !== orphanSessionId &&
      rt.state.sessions.some((session) => session.id === home) &&
      (row.text.trim() !== "" || row.attachments.length > 0)
    ) {
      // Persist the replacement first: if this write fails the orphan stays
      // held as the recovery source instead of being discarded.
      await rt.ops.qAdd("drafts", home, row.text, row.attachments, { origin: "composer" });
      await rt.ops.discardQueued(orphanSessionId, mutation.id);
      deliveryDiagnostic("queue", orphanSessionId, "anomaly.orphan_rescued", { op_id: mutation.id }, "anomaly");
      notify("A message for a deleted session was moved to this session's drafts.", "warning");
      return;
    }
    if (row === undefined) {
      // A move or edit of a row in a session that no longer exists has nothing
      // left to act on and no content of its own to keep.
      await rt.ops.discardQueued(orphanSessionId, mutation.id);
    }
  } catch (error) {
    console.warn("orphaned delivery rescue failed", error);
  }
}

/** A replayed edit or removal whose row already left the queue or drafts
 * (docs/offline-first-sync.md, conflict 5). An edit keeps its text as a new
 * draft; a removal has nothing left to do. Either way the mutation retires. */
export async function settleStaleRowMutation(
  sessionId: string,
  mutation: { id: string; name: string; args: unknown },
): Promise<void> {
  const args = mutation.args as { id?: string; row?: QueuedMessage };
  const row = args.row;
  const edit = mutation.name === "editQueue" || mutation.name === "editDraft";
  const kept = edit && row !== undefined &&
    (row.text.trim() !== "" || row.attachments.length > 0);
  try {
    if (kept) {
      deliveryDiagnostic("queue", sessionId, "anomaly.parked_stale_edit", { op_id: mutation.id }, "anomaly");
      const kind = mutation.name === "editQueue" ? "queued" : "draft";
      await parkStaleEditOnce(
        sessionId, kind, args.id ?? row.id, row.text, row.attachments,
        rt.state.drafts.get(sessionId) ?? [],
        (qClients.get(sessionId)?.pending() ?? []).map((m) => m.id),
        (cmid) => rt.ops.qAdd("drafts", sessionId, row.text, row.attachments, { origin: "composer", cmid }),
      );
    }
    await rt.ops.discardQueued(sessionId, mutation.id);
    if (row?.cmid !== undefined) {
      qStatus.delete(row.cmid);
      forgetDeliveryFailure(row.cmid);
      commitQueue(sessionId);
    }
    if (mutation.name === "editQueue" || mutation.name === "removeQueue") {
      notify(
        kept
          ? "That message was already sent. Your edit is saved as a draft."
          : "That message was already sent.",
        "warning",
      );
    } else if (kept) {
      notify("That draft no longer exists. Your edit is saved as a new draft.", "warning");
    }
  } catch (error) {
    console.warn("stale row settlement failed", error);
  }
}

export function observeRecoveredSend(env: Envelope): void {
  if (env.kind === "update" && env.update.sessionUpdate === "user_message_chunk") {
    if (env.cmid === undefined) return;
    retireEchoedRecoveryDrafts(env.session_id, [env]);
    const pending = qClients.get(env.session_id)?.pending() ?? [];
    const index = pending.findIndex((mutation) => mutation.id === env.cmid ||
      (mutation.args as { row?: QueuedMessage }).row?.cmid === env.cmid);
    const captured = olderFailedByNewCmid.get(env.cmid);
    olderFailedByNewCmid.delete(env.cmid);
    const localBubble = rt.state.optimisticMessages.get(env.session_id)?.some((row) => row.cmid === env.cmid);
    // Other devices' prompts cannot resolve this device's failed sends.
    if (index < 0 && captured === undefined && !localBubble) {
      recoveryAfterPrompt.delete(env.session_id);
      return;
    }
    const older = captured ?? pending.slice(0, Math.max(0, index)).filter((mutation) =>
      CHAT_CREATION_MUTATORS.has(mutation.name) && qStatus.get(mutation.id) === "failed"
    ).map((mutation) => mutation.id);
    recoveryAfterPrompt.set(env.session_id, older);
    return;
  }
  const older = recoveryAfterPrompt.get(env.session_id);
  if (older === undefined) return;
  const working = env.kind === "permission_request" ||
    (env.kind === "update" && env.update.sessionUpdate !== "user_message_chunk" &&
      isTurnActivityUpdate(env.update.sessionUpdate) && env.update.sessionUpdate !== "context_cleared");
  if (working) {
    recoveryAfterPrompt.delete(env.session_id);
    if (rt.state.lastError?.sessionId === env.session_id) {
      const next = { ...rt.state };
      delete next.lastError;
      setState(next);
    }
    for (const id of older) {
      void saveRecoveredSendAsDraft(env.session_id, id).catch(() => {
        reportClientLog("warn", "failed_send_recovery_deferred", "Earlier unconfirmed message remains available", { session_id: env.session_id });
      });
    }
  } else if (env.kind === "turn_end" || (env.kind === "lifecycle" &&
    (env.status === "crashed" || env.status === "interrupted"))) recoveryAfterPrompt.delete(env.session_id);
}

export async function saveRecoveredSendAsDraft(sessionId: string, id: string): Promise<boolean> {
  const key = `${sessionId}:${id}`;
  if (recoveringFailedSends.has(key)) return false;
  const pending = qClients.get(sessionId)?.pending().find((mutation) => mutation.id === id);
  const row = (pending?.args as { row?: QueuedMessage } | undefined)?.row;
  if (
    pending === undefined || row === undefined || qStatus.get(id) !== "failed"
  ) return false;
  if (row.currentTurn) return false;
  recoveringFailedSends.add(key);
  try {
    // Save first, then retire the old retry obligation. This never submits the
    // old content to the agent and a storage failure leaves the source intact.
    const cmid = recoveryDraftCmid(id);
    const client = qClients.get(sessionId);
    const visible = client?.get().drafts ?? [];
    // Match deterministic local copies by identity. Anonymous recovery rows
    // must come from the unchanged service value: an optimistic edit can still
    // carry the old rawContent blocks even though its text now differs.
    const existing = visible.some((draft) => draft.cmid === cmid) ||
      hasRecoveryDraftForSend(
        (client?.baseValue().drafts ?? []).filter((draft) => visible.includes(draft)),
        id, row,
      );
    if (!existing) await rt.ops.qAdd("drafts", sessionId, row.text, row.attachments, { origin: "composer", cmid });
    await rt.ops.discardQueued(sessionId, id);
    if (row.cmid !== undefined) {
      rt.ops.patchMessage(sessionId, row.cmid, "drop");
      if (qClients.get(sessionId)?.get().drafts.some((draft) => draft.cmid === cmid)) {
        parkedSends.set(row.cmid, { draftCmid: cmid, text: row.text, attachments: row.attachments.length });
      }
    }
    return true;
  } finally { recoveringFailedSends.delete(key); }
}

/** Park a send whose deadline ended in this session's drafts when its
 * disposition says so; anything else keeps the held red row. A failed park
 * leaves the held row in place, so the content is never lost. */
function parkUnconfirmedSend(sessionId: string, id: string, phase: DeliveryStatus): void {
  const mutation = qClients.get(sessionId)?.pending().find((m) => m.id === id);
  if (mutation === undefined) return;
  if ((mutation.args as { row?: QueuedMessage }).row?.currentTurn) return;
  const echoCmid = (mutation.args as { row?: QueuedMessage }).row?.cmid;
  const refused = qFailure.has(id) || (echoCmid !== undefined && qFailure.has(echoCmid));
  if (unconfirmedSendDisposition({ mutation: mutation.name, phase, refused }) !== "draft") return;
  // The live stream may have missed the echo (a resumed zombie socket, a
  // reload). The session snapshot confirms an accepted prompt, which retires
  // the mutation so nothing below parks or announces it.
  void hydrateSession(sessionId).catch(() => undefined).then(() =>
    saveRecoveredSendAsDraft(sessionId, id)
  ).then((parked) => {
    if (!parked) return;
    deliveryDiagnostic("delivery", sessionId, "anomaly.parked", { cmid: id, phase }, "anomaly");
    reportClientLog("info", "unconfirmed_send_parked", "Unconfirmed message saved to drafts", {
      session_id: sessionId, mutation_id: id, phase,
    });
    notify("Message wasn't delivered. Saved to drafts.", "info");
  }).catch((error: unknown) => {
    reportClientLog("warn", "unconfirmed_send_park_failed", error, { session_id: sessionId, mutation_id: id });
  });
}

export function retireEchoedRecoveryDrafts(sessionId: string, events: readonly Envelope[]): void {
  for (const draft of qClients.get(sessionId)?.get().drafts ?? []) {
    const sendId = draft.cmid === undefined ? null : recoveredSendId(draft.cmid);
    if (sendId === null || retiringRecoveryDrafts.has(draft.id)) continue;
    const echo = promptEchoText(events, sendId);
    if (echo === undefined) continue;
    const parked = parkedSends.get(sendId);
    parkedSends.delete(sendId);
    const unchanged = parked === undefined
      ? recoveryDraftMatchesEcho(draft.text, echo)
      : lateEchoRetiresRecoveryDraft(parked, draft);
    if (!unchanged) continue;
    retiringRecoveryDrafts.add(draft.id);
    reportClientLog("info", "parked_draft_retired", "Parked message was delivered; duplicate draft removed", {
      session_id: sessionId, mutation_id: sendId,
    });
    void rt.ops.removeDraft(sessionId, draft.id).catch((error: unknown) => {
      reportClientLog("warn", "parked_draft_retire_failed", error, { session_id: sessionId, mutation_id: sendId });
    }).finally(() => retiringRecoveryDrafts.delete(draft.id));
  }
}

export function commandForQueueMutation(sessionId: string, m: { name: string; id: string; args: unknown }): Inbound | null {
  return buildQueueMutationCommand(sessionId, m, qClients.get(sessionId)?.baseValue().drafts ?? [], rt.state.sessions, contentOf, cachedDeliveryOptions(sessionId)?.wrap_up_draft_supported === true);
}

export function needsDraftSource(sessionId: string): boolean {
  return qClients.get(sessionId)?.pending().some((mutation) =>
    awaitsDraftSource(sessionId, mutation)
  ) === true;
}

export function dispatchQueueMutation(sessionId: string, m: { name: string; id: string; args: unknown }): void {
  // Reconnect replay must not restart a timed-out delivery behind the user's
  // failed bubble. Explicit Retry releases this hold below.
  if (qStatus.get(m.id) === "failed") return;
  if (m.name !== "activateDraft" || commandForQueueMutation(sessionId, m) === null) {
    transmitQueueMutation(sessionId, m);
    return;
  }
  const store = qClients.get(sessionId);
  if (store === undefined || draftDispatches.has(m.id)) return;
  draftDispatches.add(m.id);
  qStatus.set(m.id, "committing");
  commitQueue(sessionId);
  void sendAfterDurableSnapshot(store, m.id, () => {
    // Same hold as the reconnect replay above: a barrier the stall watchdog
    // already gave up on must not send behind the user's failed row.
    if (qStatus.get(m.id) === "failed") return;
    transmitQueueMutation(sessionId, m);
  })
    .catch((error: unknown) => {
      if (!store.pending().some((mutation) => mutation.id === m.id)) return;
      qStatus.set(m.id, "failed");
      commitQueue(sessionId);
      notify(actionErrorMessage(error, "Draft send could not be saved locally"));
    }).finally(() => draftDispatches.delete(m.id));
}

function transmitQueueMutation(
  sessionId: string,
  m: { name: string; id: string; args: unknown },
): void {
  const currentRow = (m.args as { row?: QueuedMessage }).row;
  if (currentRow?.currentTurn) {
    void rt.ops.transmitCurrentTurn(sessionId, m.id, currentRow);
    return;
  }
  const command = commandForQueueMutation(sessionId, m);
  const sent = command !== null && rt.ops.send(command);
  deliveryDispatch(sessionId, m.name, m.id, sent, rt.socket);
  const mutationRow = (m.args as { row?: QueuedMessage }).row;
  if (SILENT_QUEUE_MUTATORS.has(m.name)) {
    // Edits and schedule changes already painted from the local mutation.
    // Advance their visible phase after the durable barrier; removes have
    // no remaining row to annotate.
    if (mutationRow !== undefined) {
      qStatus.set(m.id, statusAfterExplicitSend(sent));
      // Same watchdog contract as every other visible phase: an edit whose
      // frame left the tab must not rest on "Sending…" when no echo arrives.
      // `pending` here is picked up by the stall deadline in `commitQueue`.
      if (sent) armQTimers(sessionId, m.id, mutationRow.cmid);
      commitQueue(sessionId);
    }
    if (command === null && isConnected()) void hydrateSession(sessionId);
    return;
  }
  const attempt = QUEUE_TRANSITION_MUTATORS.has(m.name)
    ? {
      status: statusAfterExplicitSend(sent),
      armConfirmationTimeout: sent,
    }
    : durableDeliveryAttempt(sent);
  qStatus.set(m.id, attempt.status);
  const echoCmid = mutationRow?.cmid;
  if (echoCmid !== undefined && echoCmid !== m.id) {
    qStatus.set(echoCmid, attempt.status);
  }
  commitQueue(sessionId);
  if (attempt.armConfirmationTimeout) {
    armQTimers(sessionId, m.id, echoCmid);
  }
  if (command === null && isConnected()) {
    // Lazy socket bootstrap omits unfocused queues. A duplicate add_draft is
    // idempotent but has no echo, so actively recover a lost creation patch
    // through the existing deduplicated/retried HTTP bootstrap path.
    void hydrateSession(sessionId);
  }
}

// Preserve the live empty base across lazy client creation, including a
// cached outbox discovered after the socket patch.
const emptyQueueVersions = new Map<string, { generation: number; version: number }>();
export function rememberEmptyQueueVersion(sessionId: string, version: number): void {
  const previous = emptyQueueVersions.get(sessionId);
  if (previous?.generation === rt.socketGeneration && previous.version > version) return;
  emptyQueueVersions.set(sessionId, { generation: rt.socketGeneration, version });
}

export function qClient(sessionId: string): ReplicatedStore<QValue, typeof qMut> {
  if (rt.productSessionAbandoned) throw new Error("product sync owner is closed");
  let c = qClients.get(sessionId);
  if (c === undefined) {
    c = replicatedStore<QValue, typeof qMut>({
      clientId: `${syncBase}:queue:${sessionId}`,
      mutators: qMut,
      initial: emptyQueueValue<QueuedMessage>(),
      // Adds send add_draft/submit (cmid = mutation id). Local-first moves send
      // the matching activate/request_send/force/queued_to_draft command. Used
      // both for the initial send (via mutate) and the reconnect resend.
      send: (m): void => dispatchQueueMutation(sessionId, m),
      onChange: (): void => {
        commitQueue(sessionId);
      },
      // Durable outbox: cache {base, pending} per session. On reload we enumerate
      // these keys and hydrate each qClient alongside socket connection (see
      // connect()), so a staged/queued message painted instantly survives the
      // reload and re-sends; the per-session `queue_resync` (force) that follows
      // is the authority that corrects any stale cached base.
      local: queueOutboxPersistence(sessionId),
    });
    qClients.set(sessionId, c);
    const empty = emptyQueueVersions.get(sessionId);
    emptyQueueVersions.delete(sessionId);
    if (empty?.generation === rt.socketGeneration) {
      c.applyPatch(snapshotPatch(empty.version, emptyQueueValue<QueuedMessage>(), []), { force: true });
    }
    if (rt.didHydrate) {
      void restoreQueue(sessionId).catch((error: unknown) => {
        if (rt.productSessionAbandoned) return;
        const code = reportSyncStorageFailure("sync_outbox_hydrate_failed", `queue:${sessionId}`, "hydrate", error);
        notify(`Local queue could not be restored; check browser storage before sending.${code}`, "warning");
      });
    }
  }
  return c;
}

/** Restore held decisions, then this queue's durable outbox baseline. Held
 *  first: a row the user left unsent must not be resent by a reload. */
export function restoreQueue(sessionId: string): Promise<void> {
  const store = qClient(sessionId); // creating it may register this restore
  const existing = qRestores.get(sessionId);
  if (existing !== undefined) return existing;
  const started = performance.now();
  const restore = restoreHeld(sessionId).catch((error: unknown) => {
    // A lost held record must not fence this queue's writes. Its worst case is
    // a held row that offers an explicit retry instead of staying held.
    deliveryDiagnostic("queue", sessionId, "anomaly.hydrate_failed", { duration_ms: performance.now() - started, reason: "held" }, "anomaly");
    reportSyncStorageFailure("sync_held_restore_failed", `queue:${sessionId}`, "restore-held", error);
    return [] as readonly string[];
  }).then((held) => store.hydrate().then(() => held)).then((held) => {
    if (rt.productSessionAbandoned) return;
    deliveryDiagnostic("queue", sessionId, "outbox.hydrate", { entry_count: store.pending().length, pending_count: store.pending().length, parked_count: held.length, duration_ms: performance.now() - started });
    forgetSettledHeld(sessionId, held);
    commitQueue(sessionId);
    // A Hub refusal reason is not persisted, so a held prompt restored from an
    // earlier page is parked in drafts like a fresh timeout. Not awaited: the
    // draft write itself waits for this restore to finish.
    for (const id of held) parkUnconfirmedSend(sessionId, id, "failed");
    if (rt.socketReady) store.resend();
  }).catch(error => { deliveryDiagnostic("queue", sessionId, "anomaly.hydrate_failed", { duration_ms: performance.now() - started }, "anomaly"); throw error; });
  qRestores.set(sessionId, restore);
  return restore;
}

/** Borrow a session's queue store for a DURABLE write. The outbox rejects a
 *  `save` issued before its own IndexedDB read completed (`outbox_loading`), so
 *  a send tapped moments after a reload — while the queue is still restoring —
 *  would fail with an internal storage code instead of being saved. Adopt the
 *  baseline first; `restoreQueue` is single-flight and a no-op once complete. */
export async function durableQueue(
  sessionId: string,
): Promise<ReplicatedStore<QValue, typeof qMut>> {
  const store = qClient(sessionId);
  await restoreQueue(sessionId);
  return store;
}

export async function mutateQueueDurably<K extends keyof typeof qMut & string>(
  sessionId: string,
  name: K,
  args: ArgsOf<QValue, typeof qMut, K>,
  id: string,
  // Work that must finish before the durable write (restoration, a decision
  // about older held sends). It runs AFTER the preview is painted, so a slow
  // IndexedDB restore never leaves the gesture without visible feedback.
  before?: () => Promise<void>,
) {
  if (rt.productSessionAbandoned) throw new Error("product sync owner is closed");
  const previews = queuePreviews.get(sessionId) ?? new Map();
  const row = (args as { row?: QueuedMessage }).row;
  previews.set(id, {
    project: (value: QValue) =>
      (qMut[name] as (value: QValue, args: unknown) => QValue)(value, args),
    ...(row !== undefined ? { row } : {}),
  });
  queuePreviews.set(sessionId, previews);
  commitQueue(sessionId);
  try {
    await before?.();
    const store = await durableQueue(sessionId);
    if (sessionActionSnapshot() && ["submitPrompt", "activateDraft", "sendQueued", "forceQueued"].includes(name)) throw new Error("Finish or cancel the pending session action before sending.");
    return await observeMutation(sessionId, name, id, store.get().queue.length, () => store.mutateDurably(name, args, id), (args as { id?: string }).id ?? row?.id, { target: name.endsWith("Draft") ? "drafts" : name === "submitPrompt" ? "transcript" : "queue", connected: isConnected(), attachment_count: row?.attachments.length ?? 0 });
  } catch (error) {
    // A preview is not a saved message. Keep the editor/source row as recovery,
    // and remove only the bubble created by this failed outgoing transition.
    if (!rt.productSessionAbandoned && row?.cmid !== undefined &&
      ["submitPrompt", "activateDraft", "sendQueued", "forceQueued"].includes(name)) {
      const optimisticMessages = new Map(rt.state.optimisticMessages);
      const kept = (optimisticMessages.get(sessionId) ?? []).filter((message) =>
        message.cmid !== row.cmid
      );
      if (kept.length) optimisticMessages.set(sessionId, kept);
      else optimisticMessages.delete(sessionId);
      setInteractiveState({ ...rt.state, optimisticMessages });
    }
    throw error;
  } finally {
    previews.delete(id);
    if (previews.size === 0) queuePreviews.delete(sessionId);
    if (!rt.productSessionAbandoned) commitQueue(sessionId);
  }
}

/** Eager-restore every per-session queue durable outbox cached in IndexedDB,
 *  concurrently with socket connection. Enumerating
 *  the keys is what makes this correct: the qClients are created lazily during
 *  patch handling, so without enumerating we couldn't know which sessions to
 *  hydrate ahead of the resync. Each hydrate restores {base, pending} + renders
 *  via onChange; the queue_resync (force) on connect then corrects stale base. */
export async function hydrateCachedQueues(): Promise<void> {
  const sessions = await syncDatabase.queueSessions();
  if (rt.productSessionAbandoned) return;
  const ordered = sessions;
  const opened = rt.openedSessionId;
  if (opened !== undefined && ordered.includes(opened)) {
    ordered.splice(ordered.indexOf(opened), 1);
    ordered.unshift(opened);
  }
  for (let i = 0; i < ordered.length && !rt.productSessionAbandoned; i += 8) {
    const batch = ordered.slice(i, i + 8);
    const release = holdStorePresentation();
    try {
      const outcomes = await Promise.allSettled(batch.map(restoreQueue));
      outcomes.forEach((outcome, index) => {
        if (outcome.status === "rejected") reportSyncStorageFailure(
          "sync_outbox_hydrate_failed", `queue:${batch[index] ?? ""}`, "hydrate", outcome.reason,
        );
      });
    } finally {
      release();
    }
  }
}

function sameQueueRows(previous: readonly QueuedMessage[] | undefined, next: readonly QueuedMessage[]): boolean {
  return next.length === 0 ? previous === undefined :
    previous?.length === next.length && next.every((row, i) => previous[i] === row);
}

/** Render queue + drafts for one session: the sync client's view (server base +
 *  rebased optimistic adds), with the local `status` merged onto each still-
 *  pending optimistic row. */
export function commitQueue(sessionId: string): void {
  const c = qClients.get(sessionId);
  let view: QValue = c ? c.get() : emptyQueueValue<QueuedMessage>();
  const pending = c?.pending() ?? [];
  const previews = queuePreviews.get(sessionId);
  for (const [id, preview] of previews ?? []) {
    if (pending.some((mutation) => mutation.id === id)) {
      // Local apply now owns this row; do not apply the preview twice, or
      // resurrect it when a fast service acknowledgement retires the mutation.
      previews?.delete(id);
    } else {
      view = preview.project(view);
    }
  }
  if (!view.queue.length && !view.drafts.length && !view.inFlight?.length &&
    !pending.length && !previews?.size &&
    !rt.state.queues.has(sessionId) && !rt.state.drafts.has(sessionId) &&
    !rt.state.optimisticMessages.has(sessionId) && !rt.obligationsBySession.has(sessionId)) {
    reconcileStallWatchdogs(sessionId);
    return;
  }
  const pend = new Set(pending.map((m) => m.id));
  const pendingRowStatuses = new Map<string, DeliveryStatus>();
  for (const mutation of pending) {
    const row = (mutation.args as { row?: QueuedMessage }).row;
    if (row !== undefined) {
      pendingRowStatuses.set(
        row.id,
        qStatus.get(mutation.id) ?? "pending",
      );
    }
  }
  for (const [id, preview] of previews ?? []) {
    if (preview.row !== undefined) {
      pendingRowStatuses.set(preview.row.id, qStatus.get(id) ?? "committing");
    }
  }
  const withStatus = (rows: readonly QueuedMessage[]): QueuedMessage[] =>
    rows.map((r) => {
      const status = (r.cmid === undefined ? undefined : qStatus.get(r.cmid)) ??
        pendingRowStatuses.get(r.id) ??
        (r.cmid !== undefined && pend.has(r.cmid) ? "pending" : undefined);
      return status !== undefined ? withDelivery(r, status) : r;
    });
  const queues = new Map(rt.state.queues);
  const drafts = new Map(rt.state.drafts);
  const q = withStatus(view.queue);
  const d = withStatus(view.drafts);
  if (q.length > 0) queues.set(sessionId, q);
  else queues.delete(sessionId);
  if (d.length > 0) drafts.set(sessionId, d);
  else drafts.delete(sessionId);
  const inFlightCmids = new Set(
    (view.inFlight ?? []).flatMap((row) => row.cmid === undefined ? [] : [row.cmid]),
  );
  const existing = rt.state.optimisticMessages.get(sessionId) ?? [];
  const kept = existing.filter((message) =>
    message.cmid === undefined ||
    (!suppressedInFlight.has(message.cmid) && !inFlightCmids.has(message.cmid))
  ).map((message) => {
    const status = message.cmid === undefined ? undefined : qStatus.get(message.cmid);
    if (status === undefined) return message;
    const next = withDelivery(message, status);
    return next.status === message.status && next.failure === message.failure
      ? message
      : next;
  });
  const bubbles = [...kept];
  for (const row of view.inFlight ?? []) {
    if (row.cmid !== undefined && suppressedInFlight.has(row.cmid)) continue;
    if (row.cmid !== undefined && bubbles.some((message) => message.cmid === row.cmid)) {
      continue;
    }
    if (row.cmid !== undefined) {
      rememberSendImagePreviews(row.cmid, row.attachments, row.text);
    }
    bubbles.push(withDelivery(
      row,
      (row.cmid !== undefined ? qStatus.get(row.cmid) : undefined) ?? row.status ?? "pending",
    ));
  }
  if (!pending.length && !rt.obligationsBySession.has(sessionId) &&
    sameQueueRows(rt.state.queues.get(sessionId), q) &&
    sameQueueRows(rt.state.drafts.get(sessionId), d) &&
    sameQueueRows(rt.state.optimisticMessages.get(sessionId), bubbles)) {
    reconcileStallWatchdogs(sessionId);
    return;
  }
  const optimisticMessages = new Map(rt.state.optimisticMessages);
  if (bubbles.length > 0) optimisticMessages.set(sessionId, bubbles);
  else optimisticMessages.delete(sessionId);
  setInteractiveState({ ...rt.state, queues, drafts, optimisticMessages });
  // Arms/retires the stall deadlines alongside the statuses just projected, so
  // no phase this function can paint is left without an owner.
  reconcileStallWatchdogs(sessionId);
}

/** The one way an unconfirmed row reaches its terminal, escapable phase: red
 * chrome with Retry / Return / Discard. Both watchdogs end here; a transcript
 * prompt is then parked in drafts by `parkUnconfirmedSend`. */
export function failDelivery(sessionId: string, statusIds: readonly string[]): void {
  let changed = false;
  for (const id of statusIds) {
    if (qStatus.has(id) && qStatus.get(id) !== "failed") {
      qStatus.set(id, "failed");
      changed = true;
    }
  }
  if (!changed) return;
  deliveryDiagnostic("delivery", sessionId, "anomaly.failed", { entry_count: statusIds.length }, "anomaly");
  commitQueue(sessionId);
  persistHeld(sessionId);
}

export function deliveryStatusIds(
  mutationId: string,
  echoCmid: string | undefined,
): readonly string[] {
  return echoCmid === undefined || echoCmid === mutationId
    ? [mutationId]
    : [mutationId, echoCmid];
}

/** Arm the acknowledgement timeout for an optimistic queue row. The loader is
 * already visible before persistence starts, so there is no delayed shimmer. */
export function armQTimers(
  sessionId: string,
  mutationId: string,
  echoCmid?: string,
): void {
  rt.ops.clearOptTimers(mutationId);
  const statusIds = deliveryStatusIds(mutationId, echoCmid);
  optTimers.set(mutationId, {
    check: setTimeout(() => rt.ops.checkUnconfirmedDelivery(sessionId, mutationId), SEND_CHECK_MS),
    fail: armDeliveryDeadline(sessionId, mutationId, statusIds, SEND_TIMEOUT_MS),
  });
}

/** True when a deadline armed at `armedAt` fired without a fair chance to see
 * the echo: the page was frozen, hidden, offline, or has only just resumed. */
function deliveryDeadlineShouldWait(armedAt: number, delayMs: number): boolean {
  return deliveryDeadlineDeferred({
    armedAt,
    delayMs,
    now: Date.now(),
    visible: globalThis.document?.visibilityState !== "hidden",
    connectedSince: isConnected() ? rt.socketReadyAt : null,
    visibleSince: rt.visibleSince,
    settleMs: SEND_CHECK_MS,
  });
}

export function armDeliveryDeadline(
  sessionId: string,
  mutationId: string,
  statusIds: readonly string[],
  delayMs: number,
  onTimeout?: () => void,
): ReturnType<typeof setTimeout> {
  const armedAt = Date.now();
  const timer = setTimeout(() => {
    const timers = optTimers.get(mutationId);
    if (timers?.fail !== timer) return;
    if (deliveryDeadlineShouldWait(armedAt, delayMs)) {
      // Re-check through the authoritative snapshot and give the resumed
      // connection a fresh, fully observed window.
      rt.ops.checkUnconfirmedDelivery(sessionId, mutationId);
      timers.fail = armDeliveryDeadline(sessionId, mutationId, statusIds, DELIVERY_RECHECK_MS, onTimeout);
      return;
    }
    deliveryDiagnostic("delivery", sessionId, "anomaly.timeout", { cmid: mutationId }, "anomaly");
    reportClientLog("warn", "delivery_confirmation_timeout", "Outgoing message remains unconfirmed; local copy retained", {
      session_id: sessionId, mutation_id: mutationId, timeout_ms: SEND_TIMEOUT_MS,
    });
    if (onTimeout !== undefined) {
      onTimeout();
      rt.ops.clearOptTimers(mutationId);
      return;
    }
    failDelivery(sessionId, statusIds);
    rt.ops.clearOptTimers(mutationId);
    parkUnconfirmedSend(sessionId, mutationId, "sending");
  }, delayMs);
  return timer;
}

function clearStallTimer(mutationId: string): void {
  const entry = stallTimers.get(mutationId);
  if (entry === undefined) return;
  clearTimeout(entry.timer);
  stallTimers.delete(mutationId);
}

/** An activation whose server-side source id has not arrived yet. Already owned
 * by the bounded bootstrap retry in `hydrateSession`, which ends in `failed`;
 * a second watchdog would only preempt it with a worse diagnosis. */
export function awaitsDraftSource(
  sessionId: string,
  m: { name: string; id: string; args: unknown },
): boolean {
  return (m.name === "activateDraft" || m.name === "editDraft") &&
    commandForQueueMutation(sessionId, m) === null;
}

function reconcileStallWatchdogs(sessionId: string): void {
  const connected = isConnected();
  const watched = new Set<string>();
  for (const mutation of qClients.get(sessionId)?.pending() ?? []) {
    const phase = qStatus.get(mutation.id) ?? "pending";
    const delay = deliveryStallMs(phase, connected);
    if (delay === null || awaitsDraftSource(sessionId, mutation)) continue;
    watched.add(mutation.id);
    // Re-entering the same phase must not extend an already-running deadline,
    // or a chatty re-render would postpone the escape indefinitely.
    if (stallTimers.get(mutation.id)?.phase === phase) continue;
    clearStallTimer(mutation.id);
    const armedAt = Date.now();
    stallTimers.set(mutation.id, {
      session: sessionId,
      phase,
      timer: setTimeout(() => {
        stallTimers.delete(mutation.id);
        // A frozen or just-resumed page re-arms the same phase from now. A
        // local write does not wait on the network, only on a frozen page.
        const wait = phase === "committing"
          ? Date.now() - armedAt > delay + FROZEN_TIMER_SLACK_MS
          : deliveryDeadlineShouldWait(armedAt, delay);
        if (wait) reconcileStallWatchdogs(sessionId);
        else resolveStalledDelivery(sessionId, mutation.id, phase);
      }, delay),
    });
  }
  // Collect before clearing: `clearStallTimer` deletes from the map being read.
  const retired: string[] = [];
  for (const [id, entry] of stallTimers) {
    if (entry.session === sessionId && !watched.has(id)) retired.push(id);
  }
  for (const id of retired) clearStallTimer(id);
}

/** Going offline retires the `pending` deadline (waiting is correct with the
 * socket down); coming back arms it behind the reconnect replay. */
export function reconcileStallWatchdogsForEverySession(): void {
  for (const sessionId of qClients.keys()) reconcileStallWatchdogs(sessionId);
}

/** A stalled transport frame gets one silent, idempotent re-drive before the row
 * fails. Deliberately not `retryQueued`: an explicit Retry re-anchors the row to
 * the end of the queue, and transport recovery must never reorder work the user
 * did not touch.
 *
 * A stalled durability barrier gets no re-drive. An IndexedDB request cannot be
 * cancelled and the rollback would need the same wedged database, so all this
 * watchdog can honestly do is stop the spinner from claiming progress and offer
 * the decision to the user. Releasing the dispatch guard keeps that Retry real;
 * a late acknowledgement is held behind the failed row exactly like a reconnect
 * replay is. */
function resolveStalledDelivery(
  sessionId: string,
  mutationId: string,
  phase: DeliveryStatus,
): void {
  const mutation = qClients.get(sessionId)?.pending().find((m) =>
    m.id === mutationId
  );
  // Confirmed, discarded or moved on while the deadline ran.
  if (mutation === undefined || (qStatus.get(mutationId) ?? "pending") !== phase) return;
  const statusIds = deliveryStatusIds(
    mutationId,
    (mutation.args as { row?: QueuedMessage }).row?.cmid,
  );
  if (phase === "committing") {
    for (const id of statusIds) qFailure.set(id, "Couldn't save on this device");
    draftDispatches.delete(mutationId);
  } else if (isConnected()) {
    transmitQueueMutation(sessionId, mutation);
    // The frame left the tab: the acknowledgement timeout owns it from here.
    if (qStatus.get(mutationId) !== phase) return;
  }
  failDelivery(sessionId, statusIds);
  parkUnconfirmedSend(sessionId, mutationId, phase);
}
