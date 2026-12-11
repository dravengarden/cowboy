import { apiFetch, apiFetchJson } from "./api/httpClient";
// Reconciliation authority and wire helpers for background tasks (ACP subagents).
// Must not import store.ts: the store feeds it.

import { useSyncExternalStore } from "react";
import { derive, type RenderItem } from "./derive";
import { reportClientLog } from "./observability";
import type { Envelope } from "./protocol";
import {
  isWorking,
  newerSubagent,
  orphanedSubagent,
  type Subagent,
  subagentOf,
  subagentTerminal,
} from "./subagents";

// ---------------------------------------------------------------------------
// Wire

export interface SubagentStateItem {
  anchor_seq: number;
  update: Record<string, unknown>;
}

/** `subagent_state` of the focused bootstrap (Controller I5). */
export interface SubagentStateWire {
  session_id: string;
  epoch: string;
  watermark_seq: number;
  complete: boolean;
  incarnation: string | null;
  items: SubagentStateItem[];
}

interface LookupItem {
  id: string;
  status: "found" | "not_found";
  anchor_seq?: number;
  update?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Reconciliation authority

export type ReconciledBy = "live" | "bootstrap" | "lookup" | "fallback" | "not_found";

export interface AuthorityEntry {
  subagent: Subagent;
  anchorSeq: number | null;
  reconciledBy: ReconciledBy;
  reconciledAt: number;
}

export interface SessionAuthority {
  /** The Controller sent `subagent_state`; false means fallback rendering. */
  supported: boolean;
  epoch: string | null;
  complete: boolean;
  /** The worker incarnation reporting for the session now. */
  incarnation: string | null;
  watermarkSeq: number;
  entries: ReadonlyMap<string, AuthorityEntry>;
  /** Ids the Controller no longer has a row for (cleared or retired). */
  notFound: ReadonlySet<string>;
  reconciledAt: number;
}

const authorities = new Map<string, SessionAuthority>();
// Advances on every bootstrap and on Clear or deletion, so a reconciliation
// still awaiting its lookups cannot publish over what replaced it.
const generations = new Map<string, number>();
const lookupsInFlight = new Map<string, Set<string>>();
const authorityListeners = new Set<() => void>();

function emitAuthority(): void {
  for (const listener of authorityListeners) listener();
}

function subscribeAuthority(listener: () => void): () => void {
  authorityListeners.add(listener);
  return (): void => {
    authorityListeners.delete(listener);
  };
}

export function sessionAuthority(sessionId: string): SessionAuthority | undefined {
  return authorities.get(sessionId);
}

export function useSessionAuthority(sessionId: string | null): SessionAuthority | undefined {
  return useSyncExternalStore(
    subscribeAuthority,
    () => (sessionId ? authorities.get(sessionId) : undefined),
    () => undefined,
  );
}

/** Forget a session's authority (Clear, deletion, sign-out). */
export function forgetSessionAuthority(sessionId: string): void {
  advanceGeneration(sessionId);
  if (authorities.delete(sessionId)) emitAuthority();
}

function advanceGeneration(sessionId: string): number {
  const generation = (generations.get(sessionId) ?? 0) + 1;
  generations.set(sessionId, generation);
  return generation;
}

/** The highest seq a cached timeline holds; sent as `since_seq`. */
export function timelineHighWater(timeline: readonly Envelope[] | undefined): number | null {
  const last = timeline?.at(-1);
  return last === undefined ? null : last.seq;
}

/** Every subagent a timeline renders, by child id. */
function timelineSubagents(timeline: readonly Envelope[]): Map<string, Subagent> {
  const subagents = new Map<string, Subagent>();
  for (const item of derive(timeline as Envelope[])) {
    if (item.kind === "subagent") subagents.set(item.subagent.id, item.subagent);
  }
  return subagents;
}

export type LookupTransport = (sessionId: string, ids: string[]) => Promise<LookupItem[]>;

export const LOOKUP_PAGE = 200;

async function defaultLookup(sessionId: string, ids: string[]): Promise<LookupItem[]> {
  const response = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/subagents/lookup`, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!response.ok) throw new Error(`subagent lookup failed (${String(response.status)})`);
  const body = (await apiFetchJson(response)) as { items?: LookupItem[] };
  return Array.isArray(body.items) ? body.items : [];
}

let lookupTransport: LookupTransport = defaultLookup;

/** Fixtures substitute the Controller lookup. */
export function setSubagentLookupTransport(transport: LookupTransport | null): void {
  lookupTransport = transport ?? defaultLookup;
}

function subagentFromItem(update: Record<string, unknown> | undefined): Subagent | null {
  if (!update) return null;
  return subagentOf({ sessionUpdate: "cowboy_subagent", ...update } as never);
}

export interface ReconcileReport {
  checked: number;
  changed: number;
  notFound: number;
  oldestStaleAgeMs: number;
  reconciledBy: ReconciledBy;
}

/**
 * Apply a focused bootstrap's `subagent_state` and resolve every cached
 * subagent the device still renders as non-terminal that the bootstrap did
 * not cover (I6). `state === undefined` means a Controller without the
 * contract: the cached rows render as-is (I7, fallback).
 */
export async function reconcileSubagents(
  sessionId: string,
  state: SubagentStateWire | undefined,
  timeline: readonly Envelope[],
  now: () => number = Date.now,
): Promise<ReconcileReport> {
  const generation = advanceGeneration(sessionId);
  const cached = timelineSubagents(timeline);
  if (state === undefined || state === null) {
    const entries = new Map<string, AuthorityEntry>();
    for (const subagent of cached.values()) {
      entries.set(subagent.id, {
        subagent,
        anchorSeq: null,
        reconciledBy: "fallback",
        reconciledAt: now(),
      });
    }
    authorities.set(sessionId, {
      supported: false,
      epoch: null,
      complete: false,
      incarnation: null,
      watermarkSeq: timelineHighWater(timeline) ?? 0,
      entries,
      notFound: new Set(),
      reconciledAt: now(),
    });
    emitAuthority();
    return { checked: 0, changed: 0, notFound: 0, oldestStaleAgeMs: 0, reconciledBy: "fallback" };
  }
  // Every bootstrap replaces the previous authority, so a new Controller
  // epoch (or a Clear) can never merge into an older ordering.
  const entries = new Map<string, AuthorityEntry>();
  const notFound = new Set<string>();
  const reconciledAt = now();
  let changed = 0;
  let oldestStaleAgeMs = 0;
  const covered = new Set<string>();
  const apply = (
    subagent: Subagent,
    anchorSeq: number | null,
    reconciledBy: ReconciledBy,
  ): void => {
    covered.add(subagent.id);
    notFound.delete(subagent.id);
    const before = cached.get(subagent.id);
    if (before && !subagentTerminal(before) && subagentTerminal(subagent)) {
      changed += 1;
      // The cached row was last observed at its own revision (producer ms).
      if (before.revision > 0 && before.revision < reconciledAt) {
        oldestStaleAgeMs = Math.max(oldestStaleAgeMs, reconciledAt - before.revision);
      }
    }
    const current = entries.get(subagent.id);
    if (current && !newerSubagent(current.subagent, subagent)) return;
    entries.set(subagent.id, { subagent, anchorSeq, reconciledBy, reconciledAt });
  };
  for (const item of state.items) {
    const subagent = subagentFromItem(item.update);
    if (subagent) apply(subagent, item.anchor_seq ?? null, "bootstrap");
  }
  const unresolved = [...cached.values()]
    .filter((subagent) => !subagentTerminal(subagent) && !covered.has(subagent.id))
    .map((subagent) => subagent.id);
  let lookupFailed = false;
  for (let start = 0; start < unresolved.length; start += LOOKUP_PAGE) {
    const page = unresolved.slice(start, start + LOOKUP_PAGE);
    let answers: LookupItem[];
    try {
      answers = await lookupTransport(sessionId, page);
    } catch {
      // Unresolved ids keep their cached rows; the next bootstrap retries.
      lookupFailed = true;
      break;
    }
    if (generations.get(sessionId) !== generation) break;
    for (const answer of answers) {
      if (answer.status === "found") {
        const subagent = subagentFromItem(answer.update);
        if (subagent) apply(subagent, answer.anchor_seq ?? null, "lookup");
      } else if (answer.status === "not_found" && page.includes(answer.id)) {
        notFound.add(answer.id);
        entries.delete(answer.id);
      }
    }
  }
  if (generations.get(sessionId) !== generation) {
    return { checked: 0, changed: 0, notFound: 0, oldestStaleAgeMs: 0, reconciledBy: "bootstrap" };
  }
  const authority: SessionAuthority = {
    supported: true,
    epoch: state.epoch,
    complete: state.complete && !lookupFailed,
    incarnation: typeof state.incarnation === "string" ? state.incarnation : null,
    watermarkSeq: state.watermark_seq,
    entries,
    notFound,
    reconciledAt,
  };
  authorities.set(sessionId, authority);
  emitAuthority();
  const report: ReconcileReport = {
    checked: unresolved.length + state.items.length,
    changed,
    notFound: [...notFound].filter((id) => cached.has(id)).length,
    oldestStaleAgeMs,
    reconciledBy: unresolved.length > 0 ? "lookup" : "bootstrap",
  };
  reportClientLog("info", "task.reconcile", "Background tasks reconciled", {
    session_id: sessionId,
    checked: report.checked,
    changed: report.changed,
    not_found: report.notFound,
    oldest_stale_age_ms: report.oldestStaleAgeMs,
    complete: authority.complete,
  });
  return report;
}

/** The ids a bootstrap's reconciliation has not answered: non-terminal rows a
 *  later history page or replica merge introduced. A row observed after the
 *  bootstrap's watermark is on the live stream and needs no lookup. */
function unreconciledSubagents(
  subagents: readonly Subagent[],
  authority: SessionAuthority,
): string[] {
  return subagents
    .filter(
      (subagent) =>
        !subagentTerminal(subagent) &&
        !authority.entries.has(subagent.id) &&
        !authority.notFound.has(subagent.id) &&
        !observedLive(subagent, authority),
    )
    .map((subagent) => subagent.id);
}

function observedLive(subagent: Subagent, authority: SessionAuthority): boolean {
  return subagent.observedSeq !== null && subagent.observedSeq > authority.watermarkSeq;
}

/**
 * Resolve non-terminal rows that entered the timeline after the bootstrap
 * (I6): their terminal observation can predate `since_seq`, so neither the
 * bootstrap nor the immutable page that carried them will ever correct them.
 * Failed ids stay unanswered and are retried on the next timeline change.
 */
export async function reconcileLoadedSubagents(
  sessionId: string,
  subagents: readonly Subagent[],
  now: () => number = Date.now,
): Promise<void> {
  const authority = authorities.get(sessionId);
  if (!authority?.supported) return;
  const inFlight = lookupsInFlight.get(sessionId) ?? new Set<string>();
  const ids = unreconciledSubagents(subagents, authority).filter((id) => !inFlight.has(id));
  if (ids.length === 0) return;
  lookupsInFlight.set(sessionId, inFlight);
  for (const id of ids) inFlight.add(id);
  const generation = generations.get(sessionId);
  try {
    for (let start = 0; start < ids.length; start += LOOKUP_PAGE) {
      const page = ids.slice(start, start + LOOKUP_PAGE);
      const answers = await lookupTransport(sessionId, page);
      const current = authorities.get(sessionId);
      if (!current || generations.get(sessionId) !== generation) return;
      const entries = new Map(current.entries);
      const notFound = new Set(current.notFound);
      const reconciledAt = now();
      for (const answer of answers) {
        if (!page.includes(answer.id)) continue;
        const subagent = answer.status === "found" ? subagentFromItem(answer.update) : null;
        if (subagent) {
          entries.set(subagent.id, {
            subagent,
            anchorSeq: answer.anchor_seq ?? null,
            reconciledBy: "lookup",
            reconciledAt,
          });
        } else if (answer.status === "not_found") {
          notFound.add(answer.id);
        }
      }
      authorities.set(sessionId, { ...current, entries, notFound });
      emitAuthority();
    }
  } catch {
    // The rows keep their cached state; the next timeline change retries.
  } finally {
    for (const id of ids) inFlight.delete(id);
  }
}

/** A subagent row as the authority sees it now: the newer of the timeline's
 *  snapshot and the reconciled one. The fences apply to the result (I3): the
 *  timeline's own lifecycle boundary, then the current incarnation. */
export function authoritativeSubagent(
  subagent: Subagent,
  authority: SessionAuthority | undefined,
): {
  subagent: Subagent;
  reconciledBy: ReconciledBy;
  reconciledAt: number | null;
  anchorSeq: number | null;
} {
  if (!authority) {
    return { subagent, reconciledBy: "live", reconciledAt: null, anchorSeq: null };
  }
  // A `not_found` answer describes the bootstrap's moment. A snapshot observed
  // after it (the child was announced again, or the lookup raced its arrival)
  // supersedes that answer.
  if (authority.notFound.has(subagent.id) && !observedLive(subagent, authority)) {
    return {
      subagent: { ...subagent, unavailable: true, cancellable: false },
      reconciledBy: "not_found",
      reconciledAt: authority.reconciledAt,
      anchorSeq: null,
    };
  }
  const entry = authority.entries.get(subagent.id);
  let chosen = subagent;
  let reconciledBy: ReconciledBy = authority.supported ? "live" : "fallback";
  // An equal observation is the same snapshot: keep the timeline's row, which
  // carries any lifecycle fence applied since.
  if (entry && strictlyNewerSubagent(subagent, entry.subagent)) {
    chosen = {
      ...entry.subagent,
      title: entry.subagent.untitled ? subagent.title : entry.subagent.title,
    };
    reconciledBy = entry.reconciledBy;
  }
  const durable = chosen.incarnation === "durable-subagent-v1";
  if (!durable && !subagent.reporting && isWorking(chosen) && chosen.incarnation === subagent.incarnation) {
    // The timeline saw this worker stop; an older reconciled copy of its
    // snapshot does not bring it back.
    chosen = orphanedSubagent(chosen);
  }
  if (
    !durable &&
    authority.incarnation !== null &&
    chosen.incarnation !== null &&
    chosen.incarnation !== authority.incarnation &&
    !observedLive(chosen, authority)
  ) {
    // Reported by a worker that is no longer the session's: its cached work
    // state and Stop grant are invalid until the new worker reports it. A
    // snapshot past the watermark is that report; the incarnation the
    // bootstrap named is the older fact.
    chosen = orphanedSubagent(chosen);
  }
  return {
    subagent: chosen,
    reconciledBy,
    reconciledAt: entry?.reconciledAt ?? authority.reconciledAt,
    anchorSeq: entry?.anchorSeq ?? null,
  };
}

function strictlyNewerSubagent(current: Subagent, next: Subagent): boolean {
  return newerSubagent(current, next) && !newerSubagent(next, current);
}

const APPLIED = new WeakMap<
  RenderItem[],
  { authority: SessionAuthority | undefined; items: RenderItem[] }
>();

/** Replace each subagent row with its authoritative snapshot. Rows keep their
 *  transcript position (their anchor); only the content is repaired. */
export function applySubagentAuthority(
  items: RenderItem[],
  authority: SessionAuthority | undefined,
): RenderItem[] {
  if (!authority) return items;
  const cached = APPLIED.get(items);
  if (cached && cached.authority === authority) return cached.items;
  let changed = false;
  const next = items.map((item) => {
    if (item.kind !== "subagent") return item;
    const resolved = authoritativeSubagent(item.subagent, authority).subagent;
    if (resolved === item.subagent) return item;
    changed = true;
    return { ...item, subagent: resolved };
  });
  const result = changed ? next : items;
  APPLIED.set(items, { authority, items: result });
  return result;
}

/** Subagents the authority knows that the loaded transcript window does not
 *  render (their anchor is older than the window). The list still shows them. */
export function authorityOnlySubagents(
  items: readonly RenderItem[],
  authority: SessionAuthority | undefined,
): Subagent[] {
  if (!authority) return [];
  const rendered = new Set(
    items.flatMap((item) => (item.kind === "subagent" ? [item.subagent.id] : [])),
  );
  return [...authority.entries.values()]
    .filter((entry) => !rendered.has(entry.subagent.id))
    .map((entry) => authoritativeSubagent(entry.subagent, authority).subagent);
}

// ---------------------------------------------------------------------------
// TaskSummary
