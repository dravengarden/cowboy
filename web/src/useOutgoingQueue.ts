import { useEffect, useMemo, useRef, useState } from "react";
import {
  type LingeringOutgoing,
  machineWait,
  OUTGOING_ECHO_GRACE_MS,
  type OutgoingWait,
  outgoingQueueRows,
  outgoingWait,
  retainDepartedOutgoing,
} from "./outgoingDelivery";
import type { MachineSummary } from "./protocol";
import { useQueueEditHoldStatus, useRemoteQueueEditing } from "./queueEditingHold";
import { promptEchoReadyToReplaceOptimistic } from "./sendImagePreviews";
import { pendingAgentSwitch } from "./sessionContext";
import { useAnnouncedSessionContext } from "./SessionContextCue";
import { useStoreSelector } from "./store";
import type { QueuedMessage } from "./store/types";

const EMPTY_ROWS: readonly QueuedMessage[] = [];
const EMPTY_COMPOSER_QUEUE: QueuedMessage[] = [];
const EMPTY_MACHINES: readonly MachineSummary[] = [];

/** Ids of the queue rows the transcript presents as outgoing; the Queue panel
 *  leaves them out so one prompt has one place. */
export function useOutgoingQueueIds(sessionId: string): ReadonlySet<string> {
  const rows = useOutgoingQueueRows(sessionId);
  return useMemo(() => new Set(rows.map((row) => row.id)), [rows]);
}

/** The Queue panel's rows: the session queue minus the outgoing rows the
 *  transcript already shows. */
export function usePanelQueue<T extends QueuedMessage>(sessionId: string, queue: readonly T[]): T[] {
  const outgoing = useOutgoingQueueIds(sessionId);
  return useMemo(
    () => (outgoing.size === 0 ? [...queue] : queue.filter((row) => !outgoing.has(row.id))),
    [outgoing, queue],
  );
}

/** The Composer's queue and its panel rows. Outgoing rows (shown in the
 *  conversation) do not turn Send into the delivery picker. */
export function useComposerQueues(sessionId: string): { queue: QueuedMessage[]; panelQueue: QueuedMessage[] } {
  const queue = useStoreSelector((snapshot) => snapshot.queues.get(sessionId) ?? EMPTY_COMPOSER_QUEUE);
  const panelQueue = usePanelQueue(sessionId, queue);
  return { queue, panelQueue };
}

function useSessionQueue(sessionId: string): readonly QueuedMessage[] {
  return useStoreSelector((snapshot) => snapshot.queues.get(sessionId) ?? EMPTY_ROWS);
}

function useOutgoingQueueRows(sessionId: string): QueuedMessage[] {
  const session = useStoreSelector((snapshot) => snapshot.sessionsById.get(sessionId));
  const queue = useSessionQueue(sessionId);
  const localHold = useQueueEditHoldStatus(sessionId);
  const remoteEditing = useRemoteQueueEditing(sessionId);
  const agentSwitchPending = pendingAgentSwitch(useAnnouncedSessionContext(sessionId)) !== undefined;
  return useMemo(
    () => outgoingQueueRows(session, queue, {
      held: localHold !== "none" || remoteEditing !== null,
      agentSwitchPending,
    }),
    [session, queue, localHold, remoteEditing, agentSwitchPending],
  );
}

export interface OutgoingTranscriptRows {
  rows: readonly QueuedMessage[];
  wait: OutgoingWait;
}

/** Outgoing rows for the transcript tail, including rows that just left the
 *  queue for the agent and whose echo the presented timeline does not hold yet. */
export function useOutgoingTranscriptRows(sessionId: string): OutgoingTranscriptRows {
  const current = useOutgoingQueueRows(sessionId);
  const queue = useSessionQueue(sessionId);
  const session = useStoreSelector((snapshot) => snapshot.sessionsById.get(sessionId));
  const machines = useStoreSelector((snapshot) => snapshot.machines ?? EMPTY_MACHINES);
  const drafts = useStoreSelector((snapshot) => snapshot.drafts.get(sessionId) ?? EMPTY_ROWS);
  const timeline = useStoreSelector((snapshot) => snapshot.timelines.get(sessionId));
  const previousRef = useRef<{ sessionId: string; rows: readonly QueuedMessage[]; lingering: LingeringOutgoing[] }>({
    sessionId,
    rows: EMPTY_ROWS,
    lingering: [],
  });
  const [expiry, setExpiry] = useState(0);
  const lingering = useMemo(() => {
    const previous = previousRef.current.sessionId === sessionId
      ? previousRef.current
      : { rows: EMPTY_ROWS, lingering: [] };
    const next = retainDepartedOutgoing(
      previous.rows,
      previous.lingering,
      queue,
      drafts,
      (row) => promptEchoReadyToReplaceOptimistic(row, timeline ?? []),
      Date.now(),
    );
    previousRef.current = { sessionId, rows: current, lingering: next };
    return next;
    // `expiry` re-evaluates the grace window without any store change.
  }, [sessionId, current, queue, drafts, timeline, expiry]);
  useEffect(() => {
    if (lingering.length === 0) return undefined;
    const oldest = Math.min(...lingering.map((item) => item.leftAt));
    const timer = globalThis.setTimeout(
      () => setExpiry((value) => value + 1),
      Math.max(0, oldest + OUTGOING_ECHO_GRACE_MS - Date.now()) + 50,
    );
    return () => globalThis.clearTimeout(timer);
  }, [lingering]);
  const rows = useMemo(
    () => (lingering.length === 0 ? current : [...lingering.map((item) => item.row), ...current]),
    [current, lingering],
  );
  const wait = useMemo(() => outgoingWait(session, machines), [session, machines]);
  return { rows, wait };
}

/** The Machine wait of a session, or null while its Machine is connected. */
export function useMachineWait(sessionId: string): string | null {
  const session = useStoreSelector((snapshot) => snapshot.sessionsById.get(sessionId));
  const machines = useStoreSelector((snapshot) => snapshot.machines ?? EMPTY_MACHINES);
  return useMemo(() => machineWait(session, machines)?.label ?? null, [session, machines]);
}
