import type { MachineSummary, SessionMeta } from "./protocol";
import type { QueuedMessage } from "./store/types";
import { isOwnerAuthoredRow } from "./wrapUpDelivery";

// Outgoing presentation of server-queued prompts.
//
// A prompt the Hub accepted but could not hand to the agent yet (the session is
// starting, renewing its context, waiting for resources, or its Machine is
// reconnecting) used to leave the conversation for the Queue panel the moment
// the Controller confirmed it, and its send arrow there looked dead. When no
// turn is running and the queue is not held, the head of the queue is exactly
// what will be sent next, so it stays in the transcript as an outgoing message
// that says what it is waiting for and can be cancelled back to drafts.
// Delivery, ordering and persistence are unchanged: this is presentation over
// the same server rows.

export type OutgoingSession = Pick<SessionMeta, "status" | "paused" | "machine_id" | "resource_wait">;

export interface OutgoingQueueOptions {
  /** A queued row is being edited here or on another device: the Hub holds
   *  the drain, so the queue is not "about to send". */
  held: boolean;
  /** The next prompt starts a new agent; the panel owns that staged flow. */
  agentSwitchPending: boolean;
}

/** The confirmed queue rows the Hub will dispatch next, oldest first.
 *  Stops at the first row the Queue panel must keep: a local row with its own
 *  delivery chrome, a row not written by the owner, or a wrap-up request. */
export function outgoingQueueRows(
  session: OutgoingSession | undefined,
  queue: readonly QueuedMessage[],
  options: OutgoingQueueOptions,
): QueuedMessage[] {
  if (session === undefined || session.paused === true || session.status === "busy") return [];
  if (options.held || options.agentSwitchPending) return [];
  const rows: QueuedMessage[] = [];
  for (const row of queue) {
    if (row.status !== undefined) break;
    if (!isOwnerAuthoredRow(row)) break;
    if (row.wrapUp === true || row.schedule !== undefined) break;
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
  switch (session?.status) {
    case "starting":
      return { label: "Starting the agent…", tone: "progress" };
    case "exited":
    case "crashed":
    case "interrupted":
      return { label: "Restarting the agent…", tone: "progress" };
    default:
      return { label: "Sending…", tone: "progress" };
  }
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
 *  grace expires, or they reappear as drafts (cancelled or parked). A row
 *  still in the queue but no longer outgoing (a turn started, the queue was
 *  paused) belongs to the Queue panel at once and never lingers. */
export function retainDepartedOutgoing(
  previousOutgoing: readonly QueuedMessage[],
  lingering: readonly LingeringOutgoing[],
  queue: readonly QueuedMessage[],
  drafts: readonly QueuedMessage[],
  echoed: (row: QueuedMessage) => boolean,
  now: number,
): LingeringOutgoing[] {
  const queueIds = new Set(queue.map((row) => row.id));
  const draftKeys = new Set(drafts.flatMap((row) => (row.cmid === undefined ? [row.id] : [row.id, row.cmid])));
  const departed = previousOutgoing
    .filter((row) => !queueIds.has(row.id))
    .map((row) => ({ row, leftAt: now }));
  return [...lingering, ...departed].filter(({ row, leftAt }) =>
    !queueIds.has(row.id) &&
    !draftKeys.has(row.id) &&
    !(row.cmid !== undefined && draftKeys.has(row.cmid)) &&
    !echoed(row) &&
    now - leftAt < OUTGOING_ECHO_GRACE_MS
  );
}
