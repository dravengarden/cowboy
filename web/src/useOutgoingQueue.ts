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
import type { Envelope, MachineSummary } from "./protocol";
import { useQueueEditHoldStatus, useRemoteQueueEditing } from "./queueEditingHold";
import { promptEchoReadyToReplaceOptimistic } from "./sendImagePreviews";
import { pendingAgentSwitch } from "./sessionContext";
import { useAnnouncedSessionContext } from "./SessionContextCue";
import { useStoreSelector } from "./store";
import type { QueuedMessage } from "./store/types";

const EMPTY_ROWS: readonly QueuedMessage[] = [];
const EMPTY_MACHINES: readonly MachineSummary[] = [];

export interface OutgoingTranscriptRow {
  row: QueuedMessage;
  /** Left the queue for the agent; waiting only for its echo, no longer cancellable. */
  departed: boolean;
}

export interface OutgoingTranscriptRows {
  rows: readonly OutgoingTranscriptRow[];
  wait: OutgoingWait;
}

/** Outgoing mirrors for the transcript tail, including rows that just left the
 *  queue for the agent and whose echo the presented timeline does not hold yet. */
export function useOutgoingTranscriptRows(
  sessionId: string,
  presentedTimeline: readonly Envelope[],
): OutgoingTranscriptRows {
  const session = useStoreSelector((snapshot) => snapshot.sessionsById.get(sessionId));
  const queue = useStoreSelector((snapshot) => snapshot.queues.get(sessionId) ?? EMPTY_ROWS);
  const drafts = useStoreSelector((snapshot) => snapshot.drafts.get(sessionId) ?? EMPTY_ROWS);
  const machines = useStoreSelector((snapshot) => snapshot.machines ?? EMPTY_MACHINES);
  const localHold = useQueueEditHoldStatus(sessionId);
  const remoteEditing = useRemoteQueueEditing(sessionId);
  const agentSwitchPending = pendingAgentSwitch(useAnnouncedSessionContext(sessionId)) !== undefined;
  const current = useMemo(
    () => outgoingQueueRows(session, queue, machines, {
      held: localHold !== "none" || remoteEditing !== null,
      agentSwitchPending,
    }),
    [session, queue, machines, localHold, remoteEditing, agentSwitchPending],
  );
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
    // The handoff uses the timeline the transcript actually paints, so a
    // frozen presentation never drops the bubble before its echo appears.
    const next = retainDepartedOutgoing(
      previous.rows,
      previous.lingering,
      queue,
      drafts,
      (row) => promptEchoReadyToReplaceOptimistic(row, presentedTimeline),
      Date.now(),
    );
    previousRef.current = { sessionId, rows: current, lingering: next };
    return next;
    // `expiry` re-evaluates the grace window without any store change.
  }, [sessionId, current, queue, drafts, presentedTimeline, expiry]);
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
    (): OutgoingTranscriptRow[] => [
      ...lingering.map((item) => ({ row: item.row, departed: true })),
      // A stale queue snapshot must not paint an outgoing mirror over a
      // prompt whose echo is already presented as conversation history.
      ...current.filter((row) => !promptEchoReadyToReplaceOptimistic(row, presentedTimeline))
        .map((row) => ({ row, departed: false })),
    ],
    [current, lingering, presentedTimeline],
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
