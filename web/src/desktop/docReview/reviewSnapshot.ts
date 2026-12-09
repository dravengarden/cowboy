import type { SpecFileSnapshot } from "../../api/specReviewApi";
import type { ReadingMode } from "./annotations";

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
  | "cowboy_draft";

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
  provenance?: { machine: string; branch: string; sha: string };
  error?: string;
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

export function sameReviewSnapshot(a: ReviewSnapshot, b: ReviewSnapshot): boolean {
  return (
    a.revision === b.revision &&
    a.text === b.text &&
    reviewTruncated(a) === reviewTruncated(b) &&
    a.spec?.digest === b.spec?.digest &&
    a.spec?.path === b.spec?.path &&
    a.spec?.spec_meta?.id === b.spec?.spec_meta?.id &&
    a.closedIn === b.closedIn &&
    reviewStatus(a) === reviewStatus(b) &&
    a.kind === b.kind &&
    a.docId === b.docId &&
    a.messageId === b.messageId &&
    a.title === b.title &&
    a.revisionLabel === b.revisionLabel &&
    a.snapshotSha === b.snapshotSha
  );
}

export function specChangeId(path: string): string | undefined {
  return /^specs\/changes\/(chg-[0-9a-hjkmnp-tv-z]{6})-[a-z0-9]+(?:-[a-z0-9]+)*\/spec\.md$/.exec(
    path,
  )?.[1];
}

/** Only the Controller's complete, currently reviewed package digest can
 * authorize a Vasco approval. Annotation hashes are never used for this. */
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
  if (specChangeId(path) || snapshot.spec || snapshot.kind === "vasco_spec") {
    const id = specChangeId(path);
    if (
      !id ||
      snapshot.spec?.path !== path ||
      snapshot.spec.spec_meta?.id !== id ||
      !/^sha256:[0-9a-f]{64}$/.test(snapshot.spec.digest ?? "")
    ) {
      return "No complete Vasco approval digest for this change";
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

export function approvalPrompt(path: string, snapshot: ReviewSnapshot, mode: ReadingMode): string {
  const id = specChangeId(path);
  if (id) {
    const digest = snapshot.spec?.digest;
    if (
      !digest ||
      !/^sha256:[0-9a-f]{64}$/.test(digest) ||
      snapshot.spec?.path !== path ||
      snapshot.spec.spec_meta?.id !== id
    )
      return "";
    return [
      `Approved ${path} (digest: ${digest}).`,
      `Run \`vasco spec approve ${id} --digest=${digest}\`, commit the approval checkpoint, and proceed with implementation.`,
      ...(mode === "zh"
        ? [`Reviewed via verified Chinese machine translation of canonical EN digest ${digest}.`]
        : []),
    ].join("\n");
  }
  if (snapshot.kind === "vasco_spec" || snapshot.spec) return "";
  if (isPinnedMessage(snapshot)) {
    if (!snapshot.docId || !snapshot.messageId || !snapshot.title) return "";
    return `Approved pinned plan "${snapshot.title}" (${snapshot.revisionLabel ?? snapshot.revision}, ref: ${snapshot.docId} / ${snapshot.messageId}). Proceed with implementation.`;
  }
  return `Approved ${path} @ ${snapshot.revision}`;
}

export interface QuickApprovalIntent {
  sessionId: string;
  path: string;
  snapshot: ReviewSnapshot;
  prompt: string;
  operationId: string;
}

/** The user confirms the exact revision and originating session that were
 * shown when A opened the sheet, not a later/reloaded document. */
export function quickApprovalMatches(
  intent: QuickApprovalIntent,
  sessionId: string | undefined,
  path: string,
  snapshot: ReviewSnapshot,
  mode: ReadingMode,
): boolean {
  return (
    intent.sessionId === sessionId &&
    intent.path === path &&
    sameReviewSnapshot(intent.snapshot, snapshot) &&
    intent.prompt === approvalPrompt(path, snapshot, mode)
  );
}
