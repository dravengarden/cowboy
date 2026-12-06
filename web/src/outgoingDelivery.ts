import { hasRecoveryDraftForSend } from "./localFirstDelivery";
import type { MachineSummary, SessionMeta } from "./protocol";
import type { QueuedMessage } from "./store/types";
import { isOwnerAuthoredRow } from "./wrapUpDelivery";

// Outgoing presentation of server-queued prompts.
//
// A prompt the Hub accepted but could not hand to the agent yet (the session is
// starting, renewing its context, waiting for resources, or its Machine is
// reconnecting) used to vanish from the conversation into the Queue panel the
// moment the Controller confirmed it, with nothing saying why it waited. When
// the Hub will send the head of the queue by itself, the transcript mirrors
// those rows as outgoing messages that name the wait. The Queue panel keeps
// every row and all its controls (order, clear, edit, send now); delivery,
// ordering and persistence are unchanged.

export type OutgoingSession = Pick<SessionMeta, "status" | "paused" | "machine_id" | "resource_wait">;

export interface OutgoingQueueOptions {
  /** A queued row is being edited here or on another device: the Hub holds
   *  the drain, so the queue is not "about to send". */
  held: boolean;
  /** The next prompt starts a new agent; the panel owns that staged flow. */
  agentSwitchPending: boolean;
}

/** The Hub drains the queue by itself: the agent is running or starting, or
 *  dispatch is deferred on resource admission or a reconnecting Machine. A
 *  stopped agent with no such wait needs an explicit Send now instead. */
function hubSendsNext(session: OutgoingSession, machines: readonly MachineSummary[]): boolean {
  if (session.status === "running" || session.status === "starting") return true;
  if (session.status === "busy") return false;
  return Boolean(session.resource_wait) || machineWait(session, machines) !== null;
}

/** The confirmed queue rows the Hub will dispatch next by itself, oldest first.
 *  Stops at the first row a mirror cannot track: a local row with its own
 *  delivery chrome, a row not written by the owner, a wrap-up or scheduled row,
 *  or one without a client id (its echo could never retire the mirror). */
export function outgoingQueueRows(
  session: OutgoingSession | undefined,
  queue: readonly QueuedMessage[],
  machines: readonly MachineSummary[],
  options: OutgoingQueueOptions,
): QueuedMessage[] {
  if (session === undefined || session.paused === true || !hubSendsNext(session, machines)) return [];
  if (options.held || options.agentSwitchPending) return [];
  const rows: QueuedMessage[] = [];
  for (const row of queue) {
    if (row.status !== undefined) break;
    if (!isOwnerAuthoredRow(row)) break;
    if (row.wrapUp === true || row.schedule !== undefined || row.cmid === undefined) break;
    rows.push(row);
  }
  return rows;
}

export type OutgoingWaitTone = "progress" | "waiting";

export interface OutgoingWait {
  label: string;
  tone: OutgoingWaitTone;
}

/** Why an outgoing prompt has not reached the agent yet, most specific first.
 *  The browser's own connection is shown elsewhere; this names the Machine,
 *  the Hub's resource admission and the agent lifecycle behind it. */
export function outgoingWait(
  session: OutgoingSession | undefined,
  machines: readonly MachineSummary[],
): OutgoingWait {
  const machine = machineWait(session, machines);
  if (machine !== null) return machine;
  if (session?.resource_wait) return { label: session.resource_wait, tone: "waiting" };
  return session?.status === "starting"
    ? { label: "Starting the agent…", tone: "progress" }
    : { label: "Sending…", tone: "progress" };
}

/** How long a row that left the queue stays on screen waiting for its echo.
 *  The queue patch and the transcript echo travel separately; without this the
 *  bubble could blink out between them. A cancel moves it to drafts instead,
 *  which retires it at once. */
/** The session's Machine is enrolled but not connected to the Controller.
 *  Unknown Machines (registry not loaded) and local sessions never wait. */
export function machineWait(
  session: Pick<OutgoingSession, "machine_id"> | undefined,
  machines: readonly MachineSummary[],
): OutgoingWait | null {
  const machineId = session?.machine_id;
  if (machineId === undefined || machineId === "local") return null;
  const machine = machines.find((item) => item.id === machineId);
  if (machine === undefined || machine.connected) return null;
  const name = machine.display_name || machine.id;
  return machine.status === "updating"
    ? { label: `Waiting for Machine ${name} to finish updating`, tone: "waiting" }
    : { label: `Waiting for Machine ${name} to reconnect`, tone: "waiting" };
}

export const OUTGOING_ECHO_GRACE_MS = 8_000;

export interface LingeringOutgoing {
  row: QueuedMessage;
  leftAt: number;
}

/** Carry rows that just left the queue until their echo is presented, the
 *  grace expires, or they reappear (in the queue under a new id after a
 *  deferred dispatch, or as drafts). Matching is by client id, so a requeued
 *  prompt is never shown twice. A row still queued but no longer outgoing is
 *  the Queue panel's alone and never lingers. */
export function retainDepartedOutgoing(
  previousOutgoing: readonly QueuedMessage[],
  lingering: readonly LingeringOutgoing[],
  queue: readonly QueuedMessage[],
  drafts: readonly QueuedMessage[],
  echoed: (row: QueuedMessage) => boolean,
  now: number,
): LingeringOutgoing[] {
  const present = new Set([...queue, ...drafts].flatMap((row) => (row.cmid === undefined ? [] : [row.cmid])));
  const seen = new Set<string>();
  const departed = previousOutgoing.map((row) => ({ row, leftAt: now }));
  return [...lingering, ...departed].filter(({ row, leftAt }) => {
    const cmid = row.cmid;
    if (cmid === undefined || present.has(cmid) || seen.has(cmid)) return false;
    seen.add(cmid);
    return !hasRecoveryDraftForSend(drafts, cmid, row) &&
      !echoed(row) && now - leftAt < OUTGOING_ECHO_GRACE_MS;
  });
}
