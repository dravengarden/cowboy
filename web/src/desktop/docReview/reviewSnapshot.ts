import type { ReviewApprovalAction, ReviewLifecycle } from "../../api/pinnedDocsApi";
import type { SpecFileSnapshot } from "../../api/specReviewApi";
import type { ReadingMode } from "./annotations";
import { quotedDigestMatchesCanonical } from "./reviewRecognizers";

export type DocReviewStatus =
  | "live"
  | "unavailable"
  | "closed_in_git"
  | "removed"
  | "deleted_draft"
  | "detached";

export type DocReviewKind =
  | "vasco_spec"
  | "workspace_file"
  | "session_message"
  | "draft_ref"
  | "session_plan"
  | "message_ref"
  | "cowboy_draft"
  | "plugin_resource"
  | (string & {});

export interface ReviewSnapshot {
  text: string;
  revision: string;
  /** Omitted by the older, unpinned document readers. */
  status?: DocReviewStatus;
  kind?: DocReviewKind;
  docId?: string;
  title?: string;
  messageId?: string;
  revisionLabel?: string;
  snapshotSha?: string;
  snapshotTruncated?: boolean;
  truncated?: boolean;
  spec?: SpecFileSnapshot;
  closedIn?: string;
  livingSpecTargets?: readonly string[];
  provenance?: { machine: string; branch: string; sha: string; repo?: string; label?: string };
  error?: string;
  /** Additive Controller-derived review projection fields (M1). */
  lifecycle?: ReviewLifecycle | (string & {});
  canonicalDigest?: string;
  approvalAction?: ReviewApprovalAction;
  approvalTargetSessionId?: string | null;
  approvalTargetReason?: string | null;
  delegated?: boolean;
  delegationTaskId?: string | null;
  quotedDigest?: string;
  unknownSourceKind?: boolean;
  externalUrl?: string;
  resourceLabel?: string;
}

/** Legacy readers express these two states with separate fields. A poll's
 * status describes the source NOW, not the bytes the reader is holding. */
export function reviewStatus(snapshot: ReviewSnapshot): DocReviewStatus {
  if (snapshot.status && snapshot.status !== "live") return snapshot.status;
  if (snapshot.closedIn) return "closed_in_git";
  return snapshot.error ? "unavailable" : "live";
}

export function reviewTruncated(snapshot: ReviewSnapshot): boolean {
  return Boolean(snapshot.snapshotTruncated || snapshot.truncated || snapshot.spec?.truncated);
}

export function reviewDocumentKey(
  docId: string | undefined,
  sessionId: string | null | undefined,
  path: string,
): string {
  return JSON.stringify(docId ? ["pin", docId] : ["path", sessionId ?? null, path]);
}

function effectiveApprovalAction(snapshot: ReviewSnapshot): ReviewApprovalAction | undefined {
  return snapshot.approvalAction ?? (snapshot.kind === "plugin_resource" ? undefined : snapshot.spec?.approval_action ?? undefined);
}

function effectiveCanonicalDigest(snapshot: ReviewSnapshot): string | undefined {
  return snapshot.canonicalDigest ?? snapshot.spec?.digest ?? undefined;
}

export function sameReviewSnapshot(a: ReviewSnapshot, b: ReviewSnapshot): boolean {
  const actA = effectiveApprovalAction(a);
  const actB = effectiveApprovalAction(b);
  return (
    a.revision === b.revision &&
    a.text === b.text &&
    reviewTruncated(a) === reviewTruncated(b) &&
    effectiveCanonicalDigest(a) === effectiveCanonicalDigest(b) &&
    a.spec?.path === b.spec?.path &&
    a.spec?.spec_meta?.id === b.spec?.spec_meta?.id &&
    actA?.kind === actB?.kind &&
    actA?.directive === actB?.directive &&
    actA?.zh_suffix === actB?.zh_suffix &&
    a.approvalTargetSessionId === b.approvalTargetSessionId &&
    a.delegated === b.delegated &&
    a.provenance?.sha === b.provenance?.sha &&
    a.closedIn === b.closedIn &&
    reviewStatus(a) === reviewStatus(b) &&
    a.kind === b.kind &&
    a.docId === b.docId &&
    a.messageId === b.messageId &&
    a.title === b.title &&
    a.revisionLabel === b.revisionLabel &&
    a.snapshotSha === b.snapshotSha &&
    a.externalUrl === b.externalUrl &&
    a.resourceLabel === b.resourceLabel &&
    a.unknownSourceKind === b.unknownSourceKind
  );
}

/** Only the Controller's complete, verified projection and server-generated
 * ApprovalAction authorize resource approval. Web never synthesizes CLI commands. */
export function approvalDisabledReason(args: {
  path: string;
  snapshot: ReviewSnapshot;
  /** The live projection may become unavailable/closed before a reload. */
  currentStatus?: DocReviewStatus;
  stale: boolean;
  error?: string;
  mode: ReadingMode;
  translationsVerified: boolean;
}): string | undefined {
  const { snapshot, path } = args;
  if (snapshot.unknownSourceKind) return "Unsupported review resource kind (read-only)";
  const status = args.currentStatus ?? reviewStatus(snapshot);
  switch (status) {
    case "unavailable":
      return "Current disk snapshot unavailable";
    case "closed_in_git":
      return "Closed snapshot (read-only)";
    case "removed":
      return "Removed from worktree (read-only)";
    case "deleted_draft":
      return "Draft deleted (read-only)";
    case "detached":
      return "Originating session deleted (read-only)";
  }
  // Even after reconnecting, a previously non-live view must be reloaded.
  if (reviewStatus(snapshot) !== "live") return "Reload the live document before approving";
  if (reviewTruncated(snapshot)) return "Preview truncated";
  if (args.stale) return "Reload the changed document before approving";
  if (args.error) return "Current disk snapshot unavailable";
  if (args.mode === "zh" && !args.translationsVerified)
    return "ZH review requires every translatable block to be verified";
  const canonical = effectiveCanonicalDigest(snapshot);
  if (!quotedDigestMatchesCanonical(snapshot.quotedDigest, canonical))
    return "Quoted digest does not match Controller-verified digest";
  const action = effectiveApprovalAction(snapshot);
  if (snapshot.spec || snapshot.kind === "vasco_spec" || snapshot.kind === "plugin_resource") {
    if (
      !action?.directive ||
      !canonical ||
      !/^sha256:[0-9a-f]{64}$/.test(canonical) ||
      (snapshot.spec && snapshot.spec.path !== path)
    ) {
      return "No complete verified approval digest for this resource";
    }
  }
  if (isPinnedMessage(snapshot) && !(snapshot.docId && snapshot.messageId && snapshot.title))
    return "Pinned message reference unavailable";
  return undefined;
}

function isPinnedMessage(snapshot: ReviewSnapshot): boolean {
  return (
    snapshot.kind === "session_message" ||
    Boolean(snapshot.docId && (snapshot.kind === "message_ref" || snapshot.messageId))
  );
}

/** Build the approval prompt strictly from the Controller-provided
 * `ApprovalAction`, falling back only to generic Core prompts for built-in
 * workspace files and pinned messages. */
export function approvalPrompt(path: string, snapshot: ReviewSnapshot, mode: ReadingMode): string {
  if (snapshot.unknownSourceKind) return "";
  const canonical = effectiveCanonicalDigest(snapshot);
  if (!quotedDigestMatchesCanonical(snapshot.quotedDigest, canonical)) return "";
  const action = effectiveApprovalAction(snapshot);
  if (action?.directive) {
    if (snapshot.spec && snapshot.spec.path !== path) return "";
    return mode === "zh" && action.zh_suffix
      ? `${action.directive}\n${action.zh_suffix}`
      : action.directive;
  }
  if (snapshot.kind === "vasco_spec" || snapshot.kind === "plugin_resource" || snapshot.spec) return "";
  if (isPinnedMessage(snapshot)) {
    if (!snapshot.docId || !snapshot.messageId || !snapshot.title) return "";
    return `Approved pinned plan "${snapshot.title}" (${snapshot.revisionLabel ?? snapshot.revision}, ref: ${snapshot.docId} / ${snapshot.messageId}). Proceed with implementation.`;
  }
  return `Approved ${path} @ ${snapshot.revision}`;
}

export interface QuickApprovalIntent {
  /** Authoritative writable target session that will receive the approval prompt. */
  sessionId: string;
  /** Physical source session that owns the reviewed document. */
  sourceSessionId?: string;
  sourceHead?: string;
  docId?: string;
  delegated?: boolean;
  path: string;
  snapshot: ReviewSnapshot;
  prompt: string;
  operationId: string;
}

/** The user confirms the exact revision, source session/HEAD, and target
 * approval session shown when A opened the sheet, not a later/reloaded view. */
export function quickApprovalMatches(
  intent: QuickApprovalIntent,
  sessionId: string | undefined,
  path: string,
  snapshot: ReviewSnapshot,
  mode: ReadingMode,
  sourceSessionId?: string,
): boolean {
  return (
    intent.sessionId === sessionId &&
    (intent.sourceSessionId === undefined ||
      sourceSessionId === undefined ||
      intent.sourceSessionId === sourceSessionId) &&
    intent.sourceHead === snapshot.provenance?.sha &&
    intent.docId === snapshot.docId &&
    Boolean(intent.delegated) === Boolean(snapshot.delegated) &&
    intent.path === path &&
    sameReviewSnapshot(intent.snapshot, snapshot) &&
    intent.prompt === approvalPrompt(path, snapshot, mode)
  );
}
