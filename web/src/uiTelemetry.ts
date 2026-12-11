import { SignalRing } from "./uiSignalRing";
// Content-free failure/anomaly capture. Recording is a bounded in-memory
// operation; persistence, serialization and retry live on the idle lane.

import {
  SignalSpool,
  DEFAULT_SPOOL_LIMITS,
  dropEvent,
  prepareSpoolBatch,
  settleSpoolBatch,
  spoolItem,
  type BoundSpool,
  type DropCause,
  type SpoolLimits,
} from "./uiSignalSpool";
import { productSyncPrincipal } from "./productSyncIdentity";
import { productSessionSignal, ProductSessionEndEvent } from "./productSessionEnd";
import { PRODUCT_AUTH_COOKIE_CHANGED_EVENT, PRODUCT_AUTH_SESSION_EVENT } from "./productAuthEvents";
import { SignalCodes } from "./signalCodes.generated";
import { discardSignal } from "./discardSignal";
import {
  SIGNAL_DESCRIPTIONS,
  SIGNAL_FIELDS,
  UI_SIGNAL_CODES,
  UI_TELEMETRY_DOMAINS,
  type UiSignalCode,
  type UiTelemetryDomain,
} from "./signalCodes.generated";
export { UI_TELEMETRY_DOMAINS, type UiTelemetryDomain } from "./signalCodes.generated";

export type UiTelemetryLevel = "debug" | "info" | "warn" | "error";
export type UiTelemetryScalar = string | number | boolean | null;
export type UiTelemetryFields = Record<string, UiTelemetryScalar | undefined>;

export interface UiTelemetryRecord {
  ts_ms: number;
  level: "debug" | "info" | "warning" | "error";
  code: UiSignalCode;
  trace_id?: string;
  msg: string;
  fields: Record<string, UiTelemetryScalar>;
}

export interface UiTelemetryBatchPayload {
  platform: "ios" | "macos" | "web";
  surface: "mobile" | "tablet" | "desktop";
  build: string;
  events: UiTelemetryRecord[];
  batch_id: string;
  principal: string;
}

export interface UiTelemetryOptions {
  endpoint?: string;
  maxQueue?: number;
  maxBatch?: number;
  maxBodyBytes?: number;
  flushIntervalMs?: number;
  batchThreshold?: number;
  breadcrumbLimit?: number;
  rateWindowMs?: number;
  rateBudgetPerDomain?: number;
  now?: () => number;
  send?: (
    url: string,
    body: string,
    keepalive: boolean,
    signal?: AbortSignal,
  ) => Promise<number | void> | number | void;
  principal?: () => string | undefined;
  online?: () => boolean;
  openSpool?: () => Promise<BoundSpool | null>;
  withLease?: (key: string, drain: () => Promise<void>) => Promise<void>;
  spoolLimits?: Partial<SpoolLimits>;
  scheduleIdle?: (cb: () => void) => () => void;
  identity?: () => {
    platform: "ios" | "macos" | "web";
    surface: "mobile" | "tablet" | "desktop";
    build: string;
  };
}

const DEFAULT_ENDPOINT = "/api/telemetry/ui-logs";
const DEFAULT_MAX_QUEUE = 384;
const DEFAULT_MAX_BATCH = 48;
const DEFAULT_MAX_BODY_BYTES = 56 * 1024;
const DEFAULT_FLUSH_INTERVAL_MS = 15_000;
const DEFAULT_BATCH_THRESHOLD = 32;
const DEFAULT_BREADCRUMB_LIMIT = 14;
const DEFAULT_RATE_WINDOW_MS = 10_000;
const DEFAULT_RATE_BUDGET = 48;
const MAX_FIELDS_PER_RECORD = 36;
const SENSITIVE_KEY_RE =
  /token|secret|password|authorization|cookie|clipboard|prompt|raw_text|document_text|selection_text|content_text|inner_html/i;
const VALID_CODES = new Set<string>(UI_SIGNAL_CODES);
const VALID_TOKEN_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;

interface RateState {
  windowStart: number;
  count: number;
  dropped: number;
}

function defaultIdentity(): {
  platform: "ios" | "macos" | "web";
  surface: "mobile" | "tablet" | "desktop";
  build: string;
} {
  const ua = globalThis.navigator?.userAgent ?? "";
  const platform: "ios" | "macos" | "web" =
    /iPad|iPhone|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && (globalThis.navigator?.maxTouchPoints ?? 0) > 1)
      ? "ios"
      : /Macintosh/.test(ua)
        ? "macos"
        : "web";
  const coarse = globalThis.matchMedia?.("(pointer: coarse)").matches === true;
  const width = globalThis.innerWidth ?? 0;
  const surface: "mobile" | "tablet" | "desktop" = !coarse
    ? "desktop"
    : width >= 768
      ? "tablet"
      : "mobile";
  const build =
    globalThis.document
      ?.querySelector<HTMLScriptElement>('script[type="module"][src]')
      ?.src.split("/")
      .pop()
      ?.slice(0, 128) ?? "development";
  return { platform, surface, build };
}

function defaultScheduleIdle(cb: () => void): () => void {
  const ric = (
    globalThis as typeof globalThis & {
      requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }
  ).requestIdleCallback;
  const cic = (
    globalThis as typeof globalThis & {
      cancelIdleCallback?: (id: number) => void;
    }
  ).cancelIdleCallback;
  if (typeof ric === "function") {
    const id = ric(cb, { timeout: 2_000 });
    return () => {
      if (typeof cic === "function") cic(id);
    };
  }
  const timer = globalThis.setTimeout(cb, 200);
  return () => globalThis.clearTimeout(timer);
}

async function defaultSend(
  url: string,
  body: string,
  keepalive: boolean,
  signal?: AbortSignal,
): Promise<number> {
  const timeout = AbortSignal.timeout(6000);
  const init: RequestInit & { priority?: "low" } = {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body,
    keepalive,
    priority: "low",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  const response = await globalThis.fetch(url, init);
  return response.status;
}

export function round1(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
}

export function sanitizeUiTraceId(
  prefix: "s" | "ed",
  raw: string | null | undefined,
): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^a-zA-Z0-9_.:-]/g, "").slice(0, 56);
  return cleaned ? `${prefix}:${cleaned}` : undefined;
}

export function sanitizeFields(
  code: keyof typeof SIGNAL_FIELDS,
  input: UiTelemetryFields | undefined,
): Record<string, UiTelemetryScalar> {
  if (!input) return {};
  const out: Record<string, UiTelemetryScalar> = {};
  const schema = SIGNAL_FIELDS[code] as Record<string, string> | undefined;
  if (!schema) return out;
  let count = 0;
  for (const [key, value] of Object.entries(input)) {
    if (count >= MAX_FIELDS_PER_RECORD) break;
    if (value === undefined) continue;
    if (!VALID_TOKEN_RE.test(key) || SENSITIVE_KEY_RE.test(key) || !Object.hasOwn(schema, key))
      continue;
    const kind = schema[key];
    if (
      kind !== "scalar" &&
      !(kind === "string" && typeof value === "string") &&
      !(kind === "boolean" && typeof value === "boolean") &&
      !(kind === "number" && typeof value === "number") &&
      !(kind === "integer" && Number.isInteger(value))
    )
      continue;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) continue;
      out[key] = Number.isInteger(value) ? value : round1(value);
      count += 1;
    } else if (typeof value === "boolean" || value === null) {
      out[key] = value;
      count += 1;
    } else if (typeof value === "string") {
      out[key] = value.slice(0, 140);
      count += 1;
    }
  }
  return out;
}

function normalizeLevel(level: UiTelemetryLevel): UiTelemetryRecord["level"] {
  return level === "warn" ? "warning" : level;
}

function domainMap<T>(create: () => T): Record<UiTelemetryDomain, T> {
  return Object.fromEntries(UI_TELEMETRY_DOMAINS.map((domain) => [domain, create()])) as Record<
    UiTelemetryDomain,
    T
  >;
}

export class UiTelemetryClient {
  private readonly endpoint: string;
  private readonly limits: SpoolLimits;
  private readonly spool: SignalSpool;
  private readonly principal: () => string | undefined;
  private readonly online: () => boolean;
  private readonly withLease: UiTelemetryOptions["withLease"];
  private readonly flushIntervalMs: number;
  private readonly batchThreshold: number;
  private readonly breadcrumbLimit: number;
  private readonly rateWindowMs: number;
  private readonly rateBudget: number;
  private readonly now: () => number;
  private readonly send: NonNullable<UiTelemetryOptions["send"]>;
  private readonly scheduleIdle: NonNullable<UiTelemetryOptions["scheduleIdle"]>;
  private readonly identity: NonNullable<UiTelemetryOptions["identity"]>;

  private readonly queue: SignalRing;
  private breadcrumbs = domainMap<UiTelemetryRecord[]>(() => []);
  private rate = domainMap<RateState>(() => ({ windowStart: 0, count: 0, dropped: 0 }));
  private busy = { scroll: false, ime: false };
  private signedOut = false;
  private inFlight: Promise<void> | undefined;
  private active: AbortController | undefined;
  private owner: string | undefined;
  private authPaused = false;
  private wakeRetry = false;
  private sealPromise: Promise<void> | undefined;
  private pendingLoss: Partial<Record<DropCause, number>> = {};
  private storageReported = false;
  private lossRestored = false;
  private cancelIdleFlush: (() => void) | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private readonly bootTag = Math.floor(Math.random() * 0x1000000).toString(36);
  private incidentSeq = 0;
  private queueDropped = 0;

  constructor(options: UiTelemetryOptions = {}) {
    this.endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
    this.queue = new SignalRing(Math.max(1, options.maxQueue ?? DEFAULT_MAX_QUEUE));
    this.principal = options.principal ?? (() => "fixture");
    this.online = options.online ?? (() => globalThis.navigator?.onLine !== false);
    this.withLease = options.withLease;
    this.limits = {
      ...DEFAULT_SPOOL_LIMITS,
      ...options.spoolLimits,
      maxBatch: options.maxBatch ?? DEFAULT_MAX_BATCH,
      maxBodyBytes: options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    };
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.batchThreshold = options.batchThreshold ?? DEFAULT_BATCH_THRESHOLD;
    this.breadcrumbLimit = options.breadcrumbLimit ?? DEFAULT_BREADCRUMB_LIMIT;
    this.rateWindowMs = options.rateWindowMs ?? DEFAULT_RATE_WINDOW_MS;
    this.rateBudget = options.rateBudgetPerDomain ?? DEFAULT_RATE_BUDGET;
    this.now = options.now ?? (() => Date.now());
    this.spool = new SignalSpool(this.limits, this.now, options.openSpool);
    this.send = options.send ?? defaultSend;
    this.scheduleIdle = options.scheduleIdle ?? defaultScheduleIdle;
    this.identity = options.identity ?? defaultIdentity;
  }

  get pendingCount(): number {
    return this.queue.length + this.spool.pending;
  }

  get droppedCount(): number {
    return (
      this.queueDropped +
      UI_TELEMETRY_DOMAINS.reduce((sum, domain) => sum + this.rate[domain].dropped, 0)
    );
  }

  get interactionBusy(): boolean {
    return this.busy.scroll || this.busy.ime;
  }

  setBusy(channel: "scroll" | "ime", active: boolean): void {
    const wasBusy = this.busy.scroll || this.busy.ime;
    this.busy[channel] = active;
    const isBusy = this.busy.scroll || this.busy.ime;
    if (wasBusy && !isBusy && this.queue.length >= this.batchThreshold) {
      this.requestIdleFlush();
    }
  }

  sealAndClear(): Promise<void> {
    if (this.sealPromise) return this.sealPromise;
    this.signedOut = true;
    this.active?.abort();
    this.clear();
    this.stop();
    this.sealPromise = (this.inFlight ?? Promise.resolve()).then(() => this.spool.clear());
    return this.sealPromise;
  }

  clear(): void {
    this.queue.clear();
    this.pendingLoss = {};
    for (const domain of UI_TELEMETRY_DOMAINS) this.breadcrumbs[domain] = [];
    this.cancelIdleFlush?.();
    this.cancelIdleFlush = null;
  }

  private admit(domain: UiTelemetryDomain, code: UiSignalCode): boolean {
    const owner = this.principal();
    if (this.signedOut || !owner || !VALID_CODES.has(code) || !code.startsWith(`${domain}.`))
      return false;
    if (this.owner !== undefined && this.owner !== owner) {
      // A page lifetime never rebinds to another principal. Seal memory now;
      // its borrowed dataset is cleared by the existing sign-out barrier.
      this.signedOut = true;
      this.queue.clear();
      return false;
    }
    this.owner = owner;
    return true;
  }

  reconnect(): void {
    this.wakeRetry = true;
    this.requestIdleFlush();
  }

  resumeAuthenticated(): void {
    if (this.owner === this.principal() && !this.signedOut) {
      this.authPaused = false;
      this.reconnect();
    }
  }

  start(): void {
    if (this.intervalId !== null) return;
    this.intervalId = globalThis.setInterval(() => {
      this.requestIdleFlush();
    }, this.flushIntervalMs);
  }

  stop(): void {
    if (this.intervalId !== null) {
      globalThis.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.cancelIdleFlush?.();
    this.cancelIdleFlush = null;
  }

  /** Record a lightweight in-memory breadcrumb only (never uploaded unless
   *  an anomaly subsequently flushes the breadcrumb ring). */
  breadcrumb(
    domain: UiTelemetryDomain,
    code: UiSignalCode,
    _msg: string,
    fields?: UiTelemetryFields,
    traceId?: string,
  ): void {
    if (!this.admit(domain, code)) return;
    const record: UiTelemetryRecord = {
      ts_ms: this.now(),
      level: "debug",
      code,
      ...(traceId && VALID_TOKEN_RE.test(traceId) ? { trace_id: traceId } : {}),
      msg: SIGNAL_DESCRIPTIONS[code],
      fields: sanitizeFields(code, fields),
    };
    this.pushBreadcrumb(domain, record);
  }

  /** Record an ordinary UI diagnostic event subject to the per-domain rate
   *  budget. Always kept in the local breadcrumb ring too. */
  record(
    domain: UiTelemetryDomain,
    level: UiTelemetryLevel,
    code: UiSignalCode,
    _msg: string,
    fields?: UiTelemetryFields,
    traceId?: string,
  ): void {
    if (!this.admit(domain, code)) return;
    const ts = this.now();
    const sanitized = sanitizeFields(code, fields);
    const record: UiTelemetryRecord = {
      ts_ms: ts,
      level: normalizeLevel(level),
      code,
      ...(traceId && VALID_TOKEN_RE.test(traceId) ? { trace_id: traceId } : {}),
      msg: SIGNAL_DESCRIPTIONS[code],
      fields: sanitized,
    };
    this.pushBreadcrumb(domain, record);

    // Low-severity traffic must not consume the failure lane's admission.
    if (level === "warn" || level === "error") {
      this.enqueue(record);
      return;
    }
    const rate = this.rate[domain];
    if (ts - rate.windowStart >= this.rateWindowMs) {
      const prevDropped = rate.dropped;
      rate.windowStart = ts;
      rate.count = 0;
      rate.dropped = 0;
      if (prevDropped > 0) {
        record.fields.rate_dropped = prevDropped;
      }
    }
    if (rate.count >= this.rateBudget) {
      rate.dropped += 1;
      this.noteLoss("rate_limit", 1);
      return;
    }
    rate.count += 1;
    this.enqueue(record);
  }

  /** Record an anomaly event and flush the domain's recent breadcrumb ring
   *  with a shared `incident` correlation tag so AI can inspect the exact
   *  preceding state transitions. Bypasses the ordinary rate cap (bounded by
   *  the ring buffer). */
  anomaly(
    domain: UiTelemetryDomain,
    code: UiSignalCode,
    _msg: string,
    fields?: UiTelemetryFields,
    traceId?: string,
  ): void {
    if (!this.admit(domain, code)) return;
    const ts = this.now();
    const incident = `inc-${this.bootTag}-${++this.incidentSeq}`;
    const recent = this.breadcrumbs[domain];
    if (recent.length > 0) {
      for (const crumb of recent) {
        // Avoid re-emitting a record already tagged with an earlier incident.
        if (crumb.fields.incident !== undefined) continue;
        this.enqueue({
          ...crumb,
          fields: {
            ...crumb.fields,
            incident,
            breadcrumb: true,
          },
        });
      }
      this.breadcrumbs[domain] = [];
    }
    const sanitized = sanitizeFields(code, fields);
    sanitized.incident = incident;
    if (this.queueDropped > 0) {
      sanitized.queue_dropped = this.queueDropped;
    }
    this.enqueue({
      ts_ms: ts,
      level: "warning",
      code,
      ...(traceId && VALID_TOKEN_RE.test(traceId) ? { trace_id: traceId } : {}),
      msg: SIGNAL_DESCRIPTIONS[code],
      fields: sanitized,
    });
  }

  private pushBreadcrumb(domain: UiTelemetryDomain, record: UiTelemetryRecord): void {
    const ring = this.breadcrumbs[domain];
    if (ring.length >= this.breadcrumbLimit) ring.shift();
    ring.push(record);
  }

  private enqueue(record: UiTelemetryRecord): void {
    if (this.queue.push(record)) {
      this.queueDropped++;
      this.noteLoss("overflow", 1);
    }
  }

  private noteLoss(cause: DropCause, count: number): void {
    this.pendingLoss[cause] = (this.pendingLoss[cause] ?? 0) + count;
  }

  requestIdleFlush(): void {
    if (
      this.signedOut ||
      this.inFlight ||
      this.cancelIdleFlush !== null ||
      this.busy.scroll ||
      this.busy.ime
    ) {
      return;
    }
    this.cancelIdleFlush = this.scheduleIdle(() => {
      this.cancelIdleFlush = null;
      if (this.busy.scroll || this.busy.ime) return;
      this.flush(false).catch((error) => this.storageFailure(error));
    });
  }

  flush(keepalive = false): Promise<void> {
    if (this.signedOut || !this.principal()) return Promise.resolve();
    if (this.owner !== undefined && this.owner !== this.principal()) return this.sealAndClear();
    if (!keepalive && this.interactionBusy) return Promise.resolve();
    this.owner ??= this.principal();
    if (this.inFlight) return this.inFlight;
    const controller = new AbortController();
    this.active = controller;
    const work = this.persistAndDrain(keepalive, controller.signal)
      .catch((error) => {
        // The spool retained the original immutable batch. Report the bounded
        // fallback cause, not arbitrary IDB/browser exception text.
        this.storageFailure(error);
      })
      .finally(() => {
        this.inFlight = undefined;
        this.active = undefined;
      });
    this.inFlight = work;
    return work;
  }

  private storageFailure(error: unknown): void {
    if (this.storageReported || this.signedOut) return;
    this.storageReported = true;
    this.record("signals", "warn", SignalCodes.SignalsSpoolUnavailable, "spool unavailable", {
      kind:
        error instanceof Error && /^[A-Za-z0-9_.-]{1,64}$/.test(error.name)
          ? error.name
          : "unavailable",
      phase: "persistence",
    });
  }

  private async persistAndDrain(keepalive: boolean, signal: AbortSignal): Promise<void> {
    if (!this.lossRestored) {
      this.lossRestored = true;
      this.restorePagehideLoss();
    }
    const identity = this.identity();
    const records = this.queue.drain();
    for (const [cause, count] of Object.entries(this.pendingLoss))
      records.push(dropEvent(cause as DropCause, count, this.now()));
    this.pendingLoss = {};
    const outcome = await this.spool.append(records.map((record) => spoolItem(record, identity)));
    if (outcome === "unavailable") this.storageFailure(this.spool.lastFailure);
    else this.storageReported = false;
    if (
      signal.aborted ||
      this.signedOut ||
      !this.online() ||
      this.authPaused ||
      this.owner !== this.principal()
    )
      return;
    const run = () => this.drainOne(identity, keepalive, signal);
    const key = this.spool.key;
    if (key && this.withLease) await this.withLease(key, run);
    else await run();
  }

  private async drainOne(
    identity: ReturnType<UiTelemetryClient["identity"]>,
    keepalive: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const owner = this.owner;
    if (!owner || signal.aborted || this.signedOut || owner !== this.principal()) return;
    const state = await this.spool.update((stored) => {
      prepareSpoolBatch(stored, this.limits, this.now(), identity, owner);
      if (this.wakeRetry && stored.batch) stored.batch.next = 0;
    });
    this.wakeRetry = false;
    const batch = state.batch;
    if (
      !batch ||
      batch.next > this.now() ||
      signal.aborted ||
      this.signedOut ||
      owner !== this.principal()
    )
      return;
    let outcome: "accepted" | "transient" | "rejected" = "transient";
    try {
      const status = await this.send(this.endpoint, batch.body, keepalive, signal);
      if (status === 401 || status === 403) {
        this.authPaused = true;
        return;
      }
      if (status === undefined || (status >= 200 && status < 300)) outcome = "accepted";
      else if (status !== 429 && status >= 400 && status < 500) outcome = "rejected";
    } catch (error) {
      // A network rejection is a transient outcome; its exact batch is kept.
      if (signal.aborted || this.signedOut) return;
      outcome = "transient";
    }
    if (signal.aborted || this.signedOut) return;
    await this.spool.update((stored) => settleSpoolBatch(stored, batch.id, outcome, this.now()));
  }

  accountPagehide(): void {
    const lost = this.queue.length + this.spool.memoryLoss();
    if (!lost) return;
    this.noteLoss("memory_unload", lost);
    // In memory-only private mode the currently visible page still carries
    // the loss count. If sessionStorage exists, keep only a principal-scoped
    // count for the next page (no records/content).
    try {
      if (this.owner)
        globalThis.sessionStorage?.setItem(`cowboy:signal-loss:${this.owner}`, String(lost));
    } catch (error) {
      this.storageFailure(error);
    }
  }

  restorePagehideLoss(): void {
    const owner = this.principal();
    if (!owner) return;
    try {
      const key = `cowboy:signal-loss:${owner}`;
      const count = Number(globalThis.sessionStorage?.getItem(key) ?? 0);
      if (Number.isSafeInteger(count) && count > 0) this.noteLoss("memory_unload", count);
      globalThis.sessionStorage?.removeItem(key);
    } catch (error) {
      this.storageFailure(error);
    }
  }
}

async function openProductSpool(): Promise<BoundSpool | null> {
  if (!globalThis.navigator?.locks || productSessionSignal().aborted) return null;
  const owner = productSyncPrincipal();
  if (!owner) return null;
  const { productSyncDatabase } = await import("./productSyncDatabase");
  const dataset = await productSyncDatabase.ready();
  if (dataset.user_id !== owner || productSessionSignal().aborted) return null;
  return {
    key: `cowboy:signals:${dataset.dataset_id}`,
    cache: productSyncDatabase.cache({ kind: "service", state: "signal-spool" }, { strict: true }),
  };
}

const singleton = new UiTelemetryClient({
  principal: productSyncPrincipal,
  openSpool: openProductSpool,
  withLease: async (key, drain) => {
    await globalThis.navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
      if (lock) await drain();
    });
  },
});
let installed = false;

export function sealUiTelemetry(): Promise<void> {
  return singleton.sealAndClear();
}

export function installUiTelemetry(): void {
  if (installed || typeof globalThis.window === "undefined") return;
  installed = true;
  singleton.start();
  globalThis.addEventListener("cowboy:product-sign-out", (event) => {
    const cleanup = singleton.sealAndClear();
    if (event instanceof ProductSessionEndEvent) event.waitUntil(cleanup);
    else
      cleanup.catch((error) => {
        discardSignal("shutdown", error);
        singleton.accountPagehide();
      });
  });
  globalThis.addEventListener("online", () => singleton.reconnect());
  globalThis.addEventListener(PRODUCT_AUTH_COOKIE_CHANGED_EVENT, () =>
    singleton.resumeAuthenticated(),
  );
  globalThis.addEventListener(PRODUCT_AUTH_SESSION_EVENT, () => {
    singleton.restorePagehideLoss();
    singleton.resumeAuthenticated();
  });
  globalThis.addEventListener("pagehide", (event) => {
    const leaving = !(event as PageTransitionEvent).persisted;
    if (leaving && globalThis.navigator?.onLine === false) singleton.accountPagehide();
    singleton
      .flush(true)
      .then(() => {
        if (leaving && globalThis.navigator?.onLine !== false) singleton.accountPagehide();
      })
      .catch(() => singleton.accountPagehide());
  });
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (globalThis.document.visibilityState === "hidden") {
      singleton.flush(true).catch(() => singleton.accountPagehide());
    }
  });
}

export function recordClientSignalDrop(
  count: number,
  cause: DropCause,
  channel: "ui" | "otlp",
): void {
  if (count > 0)
    singleton.record("signals", "warn", SignalCodes.SignalsClientDropped, "client signal dropped", {
      count,
      cause,
      channel,
    });
}

export function isUiTelemetryBusy(): boolean {
  return singleton.interactionBusy;
}

export function setUiTelemetryBusy(channel: "scroll" | "ime", active: boolean): void {
  singleton.setBusy(channel, active);
}

export function recordUiBreadcrumb(
  domain: UiTelemetryDomain,
  code: UiSignalCode,
  msg: string,
  fields?: UiTelemetryFields,
  traceId?: string,
): void {
  singleton.breadcrumb(domain, code, msg, fields, traceId);
}

export function recordUiEvent(
  domain: UiTelemetryDomain,
  level: UiTelemetryLevel,
  code: UiSignalCode,
  msg: string,
  fields?: UiTelemetryFields,
  traceId?: string,
): void {
  singleton.record(domain, level, code, msg, fields, traceId);
}

export function recordUiAnomaly(
  domain: UiTelemetryDomain,
  code: UiSignalCode,
  msg: string,
  fields?: UiTelemetryFields,
  traceId?: string,
): void {
  singleton.anomaly(domain, code, msg, fields, traceId);
}

export function flushUiTelemetry(keepalive = false): Promise<void> {
  return singleton.flush(keepalive);
}
