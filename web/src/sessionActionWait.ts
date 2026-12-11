/** A presentation owner is local to one open confirmation, never a wire ID. */
export type SessionActionOwner = symbol;
export type SessionActionWait = {
  label: string;
  owner: SessionActionOwner | undefined;
} & ({ phase: "waiting"; cancel: () => void } | { phase: "sending"; cancel?: never });
export class SessionActionCancelled extends Error {
  constructor() {
    super("Action cancelled; the request was not sent.");
    this.name = "SessionActionCancelled";
  }
}
let pending: SessionActionWait | null = null;
const attachedOwners = new Set<SessionActionOwner>();
const listeners = new Set<() => void>();
export function waitForSnapshot<T>(
  read: () => T,
  observers: Set<() => void>,
  predicate: (value: T) => boolean,
  label: string,
  timeoutMs: number,
): Promise<void> {
  if (predicate(read())) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timeout = 0;
    const check = (): void => {
      if (!predicate(read())) return;
      observers.delete(check);
      globalThis.clearTimeout(timeout);
      resolve();
    };
    observers.add(check);
    timeout = globalThis.setTimeout(() => {
      observers.delete(check);
      reject(new Error(`${label} was not acknowledged`));
    }, timeoutMs);
    check();
  });
}
export const sessionActionSnapshot = (): SessionActionWait | null => pending;
export const sessionActionForOwner = (owner: SessionActionOwner): SessionActionWait | null =>
  pending?.owner === owner ? pending : null;
export const sessionActionWithoutOwner = (): SessionActionWait | null =>
  pending && (pending.owner === undefined || !attachedOwners.has(pending.owner)) ? pending : null;

/** If a confirmation disappears (e.g. its pane is replaced), the global
 *  host takes over the same request. It must never abandon a sent action. */
export function attachSessionActionOwner(owner: SessionActionOwner): () => void {
  attachedOwners.add(owner);
  if (pending?.owner === owner) emit();
  return () => {
    if (attachedOwners.delete(owner) && pending?.owner === owner) emit();
  };
}
export function subscribeSessionAction(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function emit(): void {
  for (const listener of listeners) listener();
}
function publish(value: SessionActionWait | null): void {
  pending = value;
  emit();
}

/** Only unsent intent can be cancelled. Never replay a command after send. */
export async function waitForSessionAction(options: {
  label: string;
  owner?: SessionActionOwner | undefined;
  ready: () => boolean;
  reconnect: () => void;
  unchanged: () => boolean;
  execute: () => Promise<void>;
  prepare?: () => Promise<void>;
  timeoutMs?: number;
}): Promise<void> {
  if (pending) throw new Error("Finish or cancel the pending session action first.");
  let cancelled = false;
  let rejectCancellation!: (error: Error) => void;
  const cancellation = new Promise<never>((_, reject) => {
    rejectCancellation = reject;
  });
  void cancellation.catch(() => {});
  const waiting: SessionActionWait = {
    label: options.label,
    owner: options.owner,
    phase: "waiting",
    cancel: () => {
      // Even a click/Esc queued against the old presentation cannot cancel
      // after send, or cancel a later request.
      if (pending !== waiting || cancelled) return;
      cancelled = true;
      rejectCancellation(new SessionActionCancelled());
    },
  };
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  publish(waiting);
  try {
    options.reconnect();
    while (!options.ready()) {
      if (cancelled) throw new SessionActionCancelled();
      if (Date.now() >= deadline)
        throw new Error(
          "Still unable to connect. Nothing was changed; please try again when connected.",
        );
      await Promise.race([
        cancellation,
        new Promise((resolve) => globalThis.setTimeout(resolve, 100)),
      ]);
    }
    if (cancelled) throw new SessionActionCancelled();
    await Promise.race([cancellation, options.prepare?.()]);
    if (cancelled) throw new SessionActionCancelled();
    if (Date.now() >= deadline)
      throw new Error("Connection check expired. Nothing was changed; please try again.");
    if (!options.ready())
      throw new Error("Connection changed. Nothing was changed; please try again.");
    if (!options.unchanged())
      throw new Error(
        "The conversation changed while reconnecting. Nothing was cleared; review it before trying again.",
      );
    publish({ label: options.label, owner: options.owner, phase: "sending" });
    await options.execute();
  } finally {
    publish(null);
  }
}
