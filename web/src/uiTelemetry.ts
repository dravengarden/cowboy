// Zero-jank, best-effort async UI diagnostic logger for Transcript scroll and
// RichText composer events.
//
// Design invariants:
// 1. Hot-path recording is O(1) in-memory object push only: zero DOM reads,
//    zero JSON serialization, zero timers per event, zero network calls.
// 2. Serialization and upload wait for browser idle time outside active
//    scrolling or IME composition, using `priority: "low"` so interactive UX
//    and WebSocket/API traffic are never contested.
// 3. Occasional loss is intentional: ring-buffer overflow and upload errors
//    drop silently without retry storms or unbounded memory growth.
// 4. Content-free: never log document text, prompts, or clipboard contents.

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
  send?: (url: string, body: string, keepalive: boolean) => Promise<void> | void;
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

function defaultSend(url: string, body: string, keepalive: boolean): Promise<void> {
  if (globalThis.navigator?.onLine === false) return Promise.resolve();
  const controller = keepalive ? undefined : new AbortController();
  const timeout = controller ? globalThis.setTimeout(() => controller.abort(), 6_000) : undefined;
  const init: RequestInit & { priority?: "low" } = {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body,
    keepalive,
    priority: "low",
    ...(controller ? { signal: controller.signal } : {}),
  };
  return globalThis
    .fetch(url, init)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      if (timeout !== undefined) globalThis.clearTimeout(timeout);
    });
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

export function sanitizeFields(code: keyof typeof SIGNAL_FIELDS, input: UiTelemetryFields | undefined): Record<string, UiTelemetryScalar> {
  if (!input) return {};
  const out: Record<string, UiTelemetryScalar> = {};
  const schema = SIGNAL_FIELDS[code] as Record<string, string> | undefined;
  if (!schema) return out;
  let count = 0;
  for (const [key, value] of Object.entries(input)) {
    if (count >= MAX_FIELDS_PER_RECORD) break;
    if (value === undefined) continue;
    if (!VALID_TOKEN_RE.test(key) || SENSITIVE_KEY_RE.test(key) || !Object.hasOwn(schema, key)) continue;
    const kind = schema[key];
    if (kind !== "scalar" &&
      !(kind === "string" && typeof value === "string") &&
      !(kind === "boolean" && typeof value === "boolean") &&
      !(kind === "number" && typeof value === "number") &&
      !(kind === "integer" && Number.isInteger(value))) continue;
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
  private readonly maxQueue: number;
  private readonly maxBatch: number;
  private readonly maxBodyBytes: number;
  private readonly flushIntervalMs: number;
  private readonly batchThreshold: number;
  private readonly breadcrumbLimit: number;
  private readonly rateWindowMs: number;
  private readonly rateBudget: number;
  private readonly now: () => number;
  private readonly send: NonNullable<UiTelemetryOptions["send"]>;
  private readonly scheduleIdle: NonNullable<UiTelemetryOptions["scheduleIdle"]>;
  private readonly identity: NonNullable<UiTelemetryOptions["identity"]>;

  private queue: UiTelemetryRecord[] = [];
  private breadcrumbs = domainMap<UiTelemetryRecord[]>(() => []);
  private rate = domainMap<RateState>(() => ({ windowStart: 0, count: 0, dropped: 0 }));
  private busy = { scroll: false, ime: false };
  private signedOut = false;
  private inFlight = false;
  private cancelIdleFlush: (() => void) | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private readonly bootTag = Math.floor(Math.random() * 0x1000000).toString(36);
  private incidentSeq = 0;
  private queueDropped = 0;

  constructor(options: UiTelemetryOptions = {}) {
    this.endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
    this.maxQueue = options.maxQueue ?? DEFAULT_MAX_QUEUE;
    this.maxBatch = options.maxBatch ?? DEFAULT_MAX_BATCH;
    this.maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.batchThreshold = options.batchThreshold ?? DEFAULT_BATCH_THRESHOLD;
    this.breadcrumbLimit = options.breadcrumbLimit ?? DEFAULT_BREADCRUMB_LIMIT;
    this.rateWindowMs = options.rateWindowMs ?? DEFAULT_RATE_WINDOW_MS;
    this.rateBudget = options.rateBudgetPerDomain ?? DEFAULT_RATE_BUDGET;
    this.now = options.now ?? (() => Date.now());
    this.send = options.send ?? defaultSend;
    this.scheduleIdle = options.scheduleIdle ?? defaultScheduleIdle;
    this.identity = options.identity ?? defaultIdentity;
  }

  get pendingCount(): number {
    return this.queue.length;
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

  setSignedOut(value: boolean): void {
    this.signedOut = value;
    if (value) {
      this.clear();
    }
  }

  clear(): void {
    this.queue = [];
    for (const domain of UI_TELEMETRY_DOMAINS) this.breadcrumbs[domain] = [];
    this.cancelIdleFlush?.();
    this.cancelIdleFlush = null;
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
    if (this.signedOut || !VALID_CODES.has(code) || !code.startsWith(`${domain}.`)) return;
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
    if (this.signedOut || !VALID_CODES.has(code) || !code.startsWith(`${domain}.`)) return;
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
      return;
    }
    rate.count += 1;
    this.enqueue(record);
    if (this.queue.length >= this.batchThreshold) {
      this.requestIdleFlush();
    }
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
    if (this.signedOut || !VALID_CODES.has(code) || !code.startsWith(`${domain}.`)) return;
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
      this.queueDropped = 0;
    }
    this.enqueue({
      ts_ms: ts,
      level: "warning",
      code,
      ...(traceId && VALID_TOKEN_RE.test(traceId) ? { trace_id: traceId } : {}),
      msg: SIGNAL_DESCRIPTIONS[code],
      fields: sanitized,
    });
    this.requestIdleFlush();
  }

  private pushBreadcrumb(domain: UiTelemetryDomain, record: UiTelemetryRecord): void {
    const ring = this.breadcrumbs[domain];
    if (ring.length >= this.breadcrumbLimit) ring.shift();
    ring.push(record);
  }

  private enqueue(record: UiTelemetryRecord): void {
    if (this.queue.length >= this.maxQueue) {
      // Evict the oldest debug/info record first so warnings/anomalies survive.
      const dropIdx = this.queue.findIndex(
        (item) => item.level === "debug" || item.level === "info",
      );
      this.queue.splice(dropIdx >= 0 ? dropIdx : 0, 1);
      this.queueDropped += 1;
    }
    this.queue.push(record);
  }

  requestIdleFlush(): void {
    if (
      this.signedOut ||
      this.inFlight ||
      this.queue.length === 0 ||
      this.cancelIdleFlush !== null ||
      this.busy.scroll ||
      this.busy.ime
    ) {
      return;
    }
    this.cancelIdleFlush = this.scheduleIdle(() => {
      this.cancelIdleFlush = null;
      if (this.busy.scroll || this.busy.ime) return;
      void this.flush(false);
    });
  }

  flush(keepalive = false): Promise<void> {
    if (this.signedOut || this.queue.length === 0) return Promise.resolve();
    if (!keepalive && (this.inFlight || this.busy.scroll || this.busy.ime)) {
      return Promise.resolve();
    }
    const batch = this.takeBatch();
    if (!batch) return Promise.resolve();
    this.inFlight = true;
    return Promise.resolve(this.send(this.endpoint, batch, keepalive))
      .catch(() => undefined)
      .finally(() => {
        this.inFlight = false;
      });
  }

  private takeBatch(): string | null {
    if (this.queue.length === 0) return null;
    const id = this.identity();
    const taken: UiTelemetryRecord[] = [];
    const encoder = new TextEncoder();
    const baseOverhead = 160;
    let approxBytes = baseOverhead;
    while (this.queue.length > 0 && taken.length < this.maxBatch) {
      const next = this.queue[0]!;
      const serialized = JSON.stringify(next);
      const itemBytes = encoder.encode(serialized).byteLength + 2;
      if (taken.length > 0 && approxBytes + itemBytes > this.maxBodyBytes) {
        break;
      }
      this.queue.shift();
      if (taken.length === 0 && approxBytes + itemBytes > this.maxBodyBytes) {
        this.queueDropped += 1;
        continue;
      }
      taken.push(next);
      approxBytes += itemBytes;
    }
    if (taken.length === 0) return null;
    const payload: UiTelemetryBatchPayload = {
      platform: id.platform,
      surface: id.surface,
      build: id.build,
      events: taken,
    };
    return JSON.stringify(payload);
  }
}

const singleton = new UiTelemetryClient();
let installed = false;

export function installUiTelemetry(): void {
  if (installed || typeof globalThis.window === "undefined") return;
  installed = true;
  singleton.start();
  globalThis.addEventListener("cowboy:product-sign-out", () => {
    singleton.setSignedOut(true);
  });
  globalThis.addEventListener("pagehide", () => {
    void singleton.flush(true);
  });
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (globalThis.document.visibilityState === "hidden") {
      void singleton.flush(true);
    }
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
