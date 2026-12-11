import { apiFetch, apiFetchJson } from "./api/httpClient";
// HTTP reads and WebSocket admission share these recovery hints. A browser's
// online bit is a scheduling hint, not evidence that the Service responded.
import { expectHttpOk } from "./httpResponse";
import { reportClientLog } from "./observability";
import { productSessionSignal } from "./productSessionEnd";

export type FailureKind =
  | "network"
  | "timeout"
  | "gateway"
  | "auth"
  | "rejected"
  | "outcome_unknown";

export interface ClientFailure {
  kind: FailureKind;
  message: string;
  diagnostic: string;
  status?: number;
}

const CONNECTION_MESSAGE =
  "Connection interrupted. Matrix will retry reading the latest data automatically.";

export function isTransientFailure(failure: ClientFailure | undefined): boolean {
  return failure?.kind === "network" || failure?.kind === "timeout" || failure?.kind === "gateway";
}

interface ErrorDetails {
  name?: string;
  message?: string;
  cause?: unknown;
  cowboyBeforeDispatch?: boolean;
  cowboyFailureKind?: FailureKind;
  cowboyFailureReason?: string;
  cowboyHttpStatus?: number;
}

function errorDetails(cause: unknown): ErrorDetails[] {
  const chain: ErrorDetails[] = [];
  while (cause && typeof cause === "object" && chain.length < 6) {
    const entry = cause as ErrorDetails;
    chain.push(entry);
    cause = entry.cause;
  }
  return chain;
}

function networkDiagnostic(entry: ErrorDetails): string | undefined {
  const message = entry.message?.trim() ?? "";
  if (/FetchEvent\.respondWith/i.test(message)) return "service_worker_fetch";
  if (
    /^(?:(?:TypeError|NetworkError): )?(?:load failed|failed to fetch|fetch failed|networkerror when attempting to fetch resource\.?|the network connection was lost\.?|network request failed|connection lost|offline)$/i.test(
      message,
    )
  )
    return "fetch_network";
  if (entry.name === "NetworkError") return "fetch_network";
  return undefined;
}

/** Called at the HTTP boundary, not on arbitrary business exceptions. A
 * status response (especially 401/403) wins over a nested body-read error. */
export function classifyReadFailure(cause: unknown, fallback: string): ClientFailure {
  const chain = errorDetails(cause);
  const message = chain[0]?.message || fallback;
  const status = chain.find(
    (entry) => typeof entry.cowboyHttpStatus === "number",
  )?.cowboyHttpStatus;
  if (status !== undefined) {
    if (status === 401 || status === 403) {
      return {
        kind: "auth",
        message: "Matrix refused authentication. Check your sign-in state.",
        diagnostic: "http_auth",
        status,
      };
    }
    if (status === 502 || status === 503 || status === 504) {
      return { kind: "gateway", message: CONNECTION_MESSAGE, diagnostic: "http_gateway", status };
    }
    return { kind: "rejected", message, diagnostic: "http_rejected", status };
  }
  for (const entry of chain) {
    const kind = entry.cowboyFailureKind;
    if (kind === "network" || kind === "timeout" || kind === "gateway") {
      // The shared plain-JS proof script emits only these closed codes.
      const reason = entry.cowboyFailureReason;
      const diagnostic =
        reason &&
        [
          "service_worker_fetch",
          "challenge_network",
          "challenge_timeout",
          "challenge_http",
        ].includes(reason)
          ? reason
          : "device_challenge";
      return { kind, message: CONNECTION_MESSAGE, diagnostic };
    }
    if (kind === "rejected") return { kind, message, diagnostic: "device_challenge_rejected" };
    if (entry.name === "AbortError" || entry.name === "TimeoutError") {
      return { kind: "timeout", message: CONNECTION_MESSAGE, diagnostic: "fetch_timeout" };
    }
    const diagnostic = networkDiagnostic(entry);
    if (diagnostic) return { kind: "network", message: CONNECTION_MESSAGE, diagnostic };
  }
  return { kind: "rejected", message, diagnostic: "read_rejected" };
}

/** A missing response after sending a mutation is not a retryable read
 * failure. Only an explicit pre-dispatch proof failure or a definite HTTP
 * refusal says it did not run. Never use this classifier to replay a write. */
export function classifyMutationFailure(cause: unknown, fallback: string): ClientFailure {
  const failure = classifyReadFailure(cause, fallback);
  const beforeDispatch = errorDetails(cause).some((entry) => entry.cowboyBeforeDispatch === true);
  const status = failure.status;
  if (!beforeDispatch && (status === undefined || status === 408 || status >= 500)) {
    return {
      ...failure,
      kind: "outcome_unknown",
      message: "Connection lost or response unavailable. The request may have reached Matrix.",
      diagnostic: "mutation_outcome_unknown",
    };
  }
  if (beforeDispatch && isTransientFailure(failure)) {
    return { ...failure, message: "Connection interrupted before the request was sent." };
  }
  return failure;
}

/** Preserve explicit HTTP rejection details and status separately so an
 * error message or response body cannot turn a refusal into a retry. */
export async function expectRecoveryHttpOk(response: Response, action: string): Promise<void> {
  if (response.ok) return;
  try {
    await expectHttpOk(response, action);
  } catch (cause) {
    throw Object.assign(new Error(cause instanceof Error ? cause.message : action, { cause }), {
      cowboyHttpStatus: response.status,
    });
  }
}

// Allow the bounded challenge burst plus the read itself. The page lifetime
// alone is not a request deadline, particularly on suspended WebKit.
export function controllerReadSignal(lifetime = productSessionSignal()): AbortSignal {
  return AbortSignal.any([lifetime, AbortSignal.timeout(30_000)]);
}

export async function readControllerJson<T>(
  url: string,
  action: string,
  signal = controllerReadSignal(),
): Promise<T> {
  const response = await apiFetch(url, { cache: "no-store", signal });
  await expectRecoveryHttpOk(response, action);
  return (await apiFetchJson(response)) as T;
}

export type RecoveryHint = "online" | "foreground" | "pageshow" | "focus" | "connection_ready";
const COALESCE_MS = 1_000;

export interface RecoveryClock {
  now(): number;
  visible(): boolean;
  online(): boolean;
  schedule(callback: () => void, delayMs: number): () => void;
}
const browserClock: RecoveryClock = {
  now: () => Date.now(),
  visible: () => globalThis.document?.visibilityState !== "hidden",
  online: () => globalThis.navigator?.onLine !== false,
  schedule(callback, delayMs) {
    const timeout = setTimeout(callback, delayMs);
    return () => clearTimeout(timeout);
  },
};

type RecoveryListener = (hint: RecoveryHint) => void;
export interface NetworkRecovery {
  subscribe(listener: RecoveryListener): () => void;
  hint(hint: RecoveryHint): void;
}
interface RecoveryEnvironment {
  clock: RecoveryClock;
  page: () => EventTarget;
  document: () => EventTarget | undefined;
  onHint?: RecoveryListener;
}

/** One lifecycle fan-out per page, installed only while readers need it.
 * The socket keeps its own liveness/probe/backoff policy. Its actual
 * bootstrap completion is forwarded here by clientConnection. */
export function createNetworkRecovery(env: RecoveryEnvironment): NetworkRecovery {
  const listeners = new Set<RecoveryListener>();
  let lastHint = -Infinity;
  let detach: (() => void) | undefined;
  function hint(reason: RecoveryHint) {
    if (!env.clock.visible() || listeners.size === 0) return;
    // A real admitted socket may have recovered after a failed foreground
    // read. Deliver it even inside the hint window; readers join in-flight
    // reads and coalesce recent successes.
    const now = env.clock.now();
    if (reason !== "connection_ready" && now - lastHint < COALESCE_MS) return;
    if (reason !== "connection_ready") lastHint = now;
    env.onHint?.(reason);
    for (const listener of listeners) listener(reason);
  }
  function attach() {
    const page = env.page();
    const doc = env.document();
    const foreground = () => {
      if (env.clock.visible()) hint("foreground");
      else lastHint = -Infinity;
    };
    const online = () => hint("online");
    const offline = () => {
      lastHint = -Infinity;
    };
    const pageshow = () => hint("pageshow");
    const focus = () => hint("focus");
    page.addEventListener("online", online);
    page.addEventListener("offline", offline);
    page.addEventListener("pageshow", pageshow);
    page.addEventListener("focus", focus);
    doc?.addEventListener("visibilitychange", foreground);
    return () => {
      page.removeEventListener("online", online);
      page.removeEventListener("offline", offline);
      page.removeEventListener("pageshow", pageshow);
      page.removeEventListener("focus", focus);
      doc?.removeEventListener("visibilitychange", foreground);
    };
  }
  return {
    hint,
    subscribe(listener) {
      if (listeners.size === 0) detach = attach();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          detach?.();
          detach = undefined;
          lastHint = -Infinity;
        }
      };
    },
  };
}

function reportRecovery(...args: Parameters<typeof reportClientLog>): void {
  try {
    reportClientLog(...args);
  } catch {
    // A diagnostic must not break recovery in a restricted browser context.
  }
}

let lastHintLog = -Infinity;
export const clientNetworkRecovery = createNetworkRecovery({
  clock: browserClock,
  page: () => globalThis,
  document: () => globalThis.document,
  onHint: (reason) => {
    const now = Date.now();
    if (now - lastHintLog < 5_000) return;
    lastHintLog = now;
    reportRecovery("info", "client_read_recovery", "Rechecking foreground data", { reason });
  },
});

interface RecoveringReadOptions<T> {
  resource: string;
  fallback: string;
  active(): boolean;
  read(): Promise<T>;
  accept(value: T): void;
  onFailure(failure: ClientFailure | undefined): void;
  clock?: RecoveryClock;
  recovery?: NetworkRecovery;
}

/** Single-flight read with a trailing invalidation for server-pushed changes,
 * and a transient-failure-only fallback. No mutation may be passed as read.
 * The owner keeps the last good value on failure. Lifecycle hints and manual
 * read retries join the same promise. */
export function createRecoveringRead<T>(options: RecoveringReadOptions<T>) {
  const clock = options.clock ?? browserClock;
  const recovery = options.recovery ?? clientNetworkRecovery;
  let pending: Promise<void> | undefined;
  let invalidated = false;
  let watchers = 0;
  let generation = 0;
  let lastRecovery = -Infinity;
  let failure: ClientFailure | undefined;
  let failures = 0;
  let cancelRetry: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;

  function stopRetry() {
    cancelRetry?.();
    cancelRetry = undefined;
  }

  function scheduleRetry() {
    if (
      !watchers ||
      !options.active() ||
      !isTransientFailure(failure) ||
      !clock.visible() ||
      !clock.online() ||
      cancelRetry
    )
      return;
    cancelRetry = clock.schedule(
      () => {
        cancelRetry = undefined;
        if (watchers && options.active() && clock.visible() && clock.online()) void load();
      },
      Math.min(30_000, 3_000 * 2 ** Math.min(failures - 1, 4)),
    );
  }

  function settled(next: ClientFailure | undefined) {
    if (next && (next.diagnostic !== failure?.diagnostic || next.status !== failure.status)) {
      reportRecovery("warn", "client_read_failed", "Could not synchronize client data", {
        resource: options.resource,
        kind: next.kind,
        reason: next.diagnostic,
        status: next.status ?? 0,
      });
    } else if (!next && failure) {
      reportRecovery("info", "client_read_recovered", "Client data synchronized", {
        resource: options.resource,
      });
    }
    failure = next;
    failures = isTransientFailure(next) ? failures + 1 : 0;
    options.onFailure(next);
  }

  function load(): Promise<void> {
    if (!options.active()) return Promise.resolve();
    if (pending) return pending;
    stopRetry();
    const current = generation;
    const active = () => current === generation && options.active();
    const run = (async () => {
      do {
        invalidated = false;
        try {
          const value = await options.read();
          if (!active()) return;
          options.accept(value);
          settled(undefined);
        } catch (cause) {
          if (!active()) return;
          settled(classifyReadFailure(cause, options.fallback));
        }
      } while (invalidated && active());
    })().finally(() => {
      if (pending !== run) return;
      pending = undefined;
      // A push may have arrived after the last loop check.
      if (invalidated && active()) return load();
      scheduleRetry();
      return undefined;
    });
    pending = run;
    return run;
  }

  function recover(hint?: RecoveryHint): Promise<void> {
    if (!clock.visible() || !options.active()) return Promise.resolve();
    if (pending) {
      if (hint) lastRecovery = clock.now();
      return pending;
    }
    if (hint === "connection_ready" && clock.now() - lastRecovery < COALESCE_MS && !failure) {
      return Promise.resolve();
    }
    if (hint) lastRecovery = clock.now();
    return load();
  }

  return {
    load,
    recover,
    invalidate() {
      invalidated = true;
      return load();
    },
    watch() {
      if (watchers++ === 0) {
        unsubscribe = recovery.subscribe((hint) => {
          void recover(hint);
        });
        void recover();
      }
      return () => {
        if (--watchers === 0) {
          unsubscribe?.();
          unsubscribe = undefined;
          stopRetry();
        }
      };
    },
    reset() {
      generation += 1;
      pending = undefined;
      invalidated = false;
      failure = undefined;
      failures = 0;
      lastRecovery = -Infinity;
      stopRetry();
    },
  };
}

/** All transient read failures are one connectivity notice, not one box
 * per endpoint. Definite, distinct rejections retain their own explanation. */
export function groupReadFailures<T>(
  entries: readonly { source: T; failure: ClientFailure | undefined }[],
) {
  const grouped = new Map<string, { failure: ClientFailure; sources: T[] }>();
  for (const { source, failure } of entries) {
    if (!failure) continue;
    const key = isTransientFailure(failure) ? "connection" : `${failure.kind}:${failure.message}`;
    const group = grouped.get(key);
    if (group) group.sources.push(source);
    else grouped.set(key, { failure, sources: [source] });
  }
  return [...grouped].map(([key, group]) => ({ key, ...group }));
}
