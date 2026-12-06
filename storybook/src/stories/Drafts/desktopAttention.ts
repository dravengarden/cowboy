import { useSyncExternalStore } from "react";
import { DEMO_NOW } from "../../runtime/mockCowboyFixtures";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";
import type { DockRequest } from "./DesktopApprovalDockDraft";
import type { DesktopSurfaceId } from "./cockpitFixtures";

/*
 * Attention banner + jump-and-return (requirements L78,
 * `docs/design/attention-banner.md`). A blocking request is drawn once: in the
 * dock of the pane that shows its session, otherwise in the one banner at the
 * top of the work area. This module holds the request model, the draft-local
 * requests of other sessions, and the state that must outlive a work-stage
 * remount: answered draft requests, snoozes, the jumplist and a pending
 * automatic return.
 */

/** Who a request belongs to: a session (top-level) or a child of the root. */
export type AttentionOwner =
  | { readonly kind: "session"; readonly sessionId: string }
  | { readonly kind: "child"; readonly childId: string; readonly parentId: string };

/** How an answer reaches the request's owner. */
export type AttentionSource =
  | { readonly type: "perm"; readonly sessionId: string; readonly requestId: string }
  | { readonly type: "child"; readonly childId: string }
  | { readonly type: "draft" };

export interface AttentionRequest extends DockRequest {
  readonly owner: AttentionOwner;
  readonly source: AttentionSource;
  /** Banner line: who and where, e.g. `Grok Build · child of cardea-v3-cutover`. */
  readonly who: string;
  /** Session name used by `Answered · back in …` and Go's tooltip. */
  readonly sessionLabel: string;
  /** When it started waiting; the banner is oldest first. */
  readonly sinceMs: number;
}

/** Bare letters of the `␣A` layer that are navigation, never answers. */
export const ATTENTION_NAV_LETTERS = {
  go: "G",
  next: "J",
  previous: "K",
  snooze: "Z",
  more: "M",
} as const;

export const SNOOZE_MS = 10 * 60_000;

/**
 * The hub dispatches this when the `␣A` group opens (leader `A`, the status
 * chip, the which-key entry): the stage opens Peek when `␣A` lands in the
 * banner. Letters still arrive as `APPROVAL_ANSWER_EVENT`.
 */
export const APPROVAL_GROUP_EVENT = "cowboy:approval-group";

/**
 * Requests waiting in other top-level sessions. The wire fixtures model one
 * pending permission (the root's staging dry-run); these stand in for the
 * rest of the fleet until the mock carries them.
 */
export const OTHER_SESSION_REQUESTS: readonly (Omit<AttentionRequest, "mark" | "choices"> & {
  readonly provider: string;
})[] = [
  {
    key: "draft:retry:cargo-test",
    kind: "permission",
    owner: { kind: "session", sessionId: COCKPIT_IDS.retry },
    source: { type: "draft" },
    provider: "claude-code",
    title: "Claude Code wants to run a command",
    summary: "Run the APNs retry tests with jitter enabled",
    agent: "Claude Code",
    where: "hawk · apns-retry-jitter",
    who: "Claude Code · apns-retry-jitter",
    sessionLabel: "apns-retry-jitter",
    subject:
      "nix develop -c cargo test --locked -p cardea-worker \\\n  --test apns_retry -- --include-ignored jitter",
    sinceMs: DEMO_NOW - 2 * 60_000,
  },
  {
    key: "draft:garden:deploy",
    kind: "permission",
    owner: { kind: "session", sessionId: COCKPIT_IDS.garden },
    source: { type: "draft" },
    provider: "deepseek-harness",
    title: "DeepSeek wants to deploy",
    summary: "Deploy the typography follow-up to production",
    agent: "DeepSeek",
    where: "falcon · garden-typography",
    who: "DeepSeek · 书架 · typography follow-up",
    sessionLabel: "书架 · typography follow-up",
    subject: "pnpm build && wrangler pages deploy dist --project-name garden --env production",
    sinceMs: DEMO_NOW - 70_000,
  },
];

// ── Store (survives work-stage remounts; one per page) ─────────────────────

/** A place on screen the jumplist can return to. */
export interface JumpLocation {
  readonly rootId: string;
  readonly paneId: "pane-1" | "pane-2" | "pane-3" | "pane-4";
  readonly surface: DesktopSurfaceId;
  /** Agents child shown in the pane, if any. */
  readonly childId: string | null;
  /** Scroll offsets of the pane's scrollers, in document order. */
  readonly scroll: readonly number[];
  /** Human name for snackbars (`back in …`). */
  readonly label: string;
  /** The open top-tab item (a standalone Draft/Doc is not a session root). */
  readonly itemId?: string | undefined;
}

export interface AttentionState {
  /** Draft requests already answered (other sessions). */
  readonly answered: readonly string[];
  /** Request key → snoozed until (ms epoch). */
  readonly snoozed: Readonly<Record<string, number>>;
  readonly jumps: readonly JumpLocation[];
  /** Vim jumplist index; `jumps.length` = at the tip. */
  readonly jumpIndex: number;
  /**
   * `␣AG` went to this request: once it is answered there, return to the
   * origin. `seen` turns true once the request is on screen; leaving it
   * after that cancels the return.
   */
  readonly pendingReturn: { readonly key: string; readonly seen: boolean } | null;
}

const INITIAL: AttentionState = {
  answered: [],
  snoozed: {},
  jumps: [],
  jumpIndex: 0,
  pendingReturn: null,
};

let state: AttentionState = INITIAL;
const listeners = new Set<() => void>();

export function getAttentionState(): AttentionState {
  return state;
}

export function updateAttention(fn: (prev: AttentionState) => AttentionState): void {
  const next = fn(state);
  if (next === state) return;
  state = next;
  for (const l of listeners) l();
}

export function resetAttention(): void {
  updateAttention(() => INITIAL);
}

export function useAttentionState(): AttentionState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

/** Push the origin before a jump (drops any forward entries, like Vim). */
export function pushJump(origin: JumpLocation): void {
  updateAttention((prev) => {
    const jumps = [...prev.jumps.slice(0, prev.jumpIndex), origin].slice(-50);
    return { ...prev, jumps, jumpIndex: jumps.length };
  });
}

/**
 * `⌃-`: step back. At the tip the current place is appended first so `⌃⇧-`
 * can come back to it. Returns the location to restore, or null.
 */
export function jumpBack(current: JumpLocation): JumpLocation | null {
  const prev = state;
  if (prev.jumpIndex <= 0) return null;
  const jumps = prev.jumpIndex === prev.jumps.length ? [...prev.jumps, current] : prev.jumps;
  const jumpIndex = prev.jumpIndex - 1;
  updateAttention((s) => ({ ...s, jumps, jumpIndex }));
  return jumps[jumpIndex] ?? null;
}

/** `⌃⇧-`: step forward. */
export function jumpForward(): JumpLocation | null {
  const prev = state;
  if (prev.jumpIndex + 1 >= prev.jumps.length) return null;
  const jumpIndex = prev.jumpIndex + 1;
  updateAttention((s) => ({ ...s, jumpIndex }));
  return prev.jumps[jumpIndex] ?? null;
}

export function snooze(key: string, nowMs: number): void {
  updateAttention((prev) => ({ ...prev, snoozed: { ...prev.snoozed, [key]: nowMs + SNOOZE_MS } }));
}

export function isSnoozed(s: AttentionState, key: string, nowMs: number): boolean {
  const until = s.snoozed[key];
  return until !== undefined && until > nowMs;
}
