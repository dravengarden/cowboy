import type {
  PinnedDocDetail,
  PinnedDocState,
  SessionPinnedDoc,
  SessionPinnedDocs,
} from "../api/pinnedDocsApi";
import type { SessionFoldersValue } from "../sessionFolders";
import type { ReviewSnapshot } from "../desktop/docReview/reviewSnapshot";

export const PINNED_DOC_PREFIX = "pinned_doc:";
export const NO_PINNED_DOCS: SessionPinnedDoc[] = [];
export const EMPTY_SESSION_PINS: SessionPinnedDocs = { docs: NO_PINNED_DOCS, active_spec_id: null };

export const pinnedDocKey = (id: string) => PINNED_DOC_PREFIX + id;
export function pinnedDocId(key: string | null | undefined): string | undefined {
  return key?.startsWith(PINNED_DOC_PREFIX)
    ? key.slice(PINNED_DOC_PREFIX.length) || undefined
    : undefined;
}

export function docInTrash(doc: SessionPinnedDoc, folders: SessionFoldersValue) {
  return (
    doc.trashed_at_ms != null ||
    folders.folders.some(
      (folder) => folder.id === doc.sidebar_folder_id && folder.trashed_at_ms !== undefined,
    )
  );
}

export function liveSidebarDocs(docs: readonly SessionPinnedDoc[], folders: SessionFoldersValue) {
  return docs.filter((doc) => doc.promoted_to_sidebar && !docInTrash(doc, folders));
}

export function activeSessionDocs(pins: SessionPinnedDocs) {
  return pins.docs.filter((doc) => doc.status === "active" && doc.trashed_at_ms == null);
}

/** Human active-spec choice (returned by the Controller) wins over other pins. */
export function preferredPin(pins: SessionPinnedDocs) {
  const docs = activeSessionDocs(pins);
  return (
    docs.find((doc) => doc.source_kind === "vasco_spec" && doc.change_id === pins.active_spec_id) ??
    (pins.active_spec_id ? undefined : docs[0])
  );
}

export function docPath(doc: SessionPinnedDoc): string {
  return (
    doc.workspace_path ??
    (doc.message_id ? `reply:${doc.message_id}` : doc.draft_id ? `draft:${doc.draft_id}` : doc.id)
  );
}

export const DOC_STATE_LABELS: Record<PinnedDocState, string> = {
  live: "Live",
  unavailable: "Worktree unavailable · last snapshot",
  closed_in_git: "Closed in Git",
  removed: "Removed · last snapshot",
  deleted_draft: "Draft deleted",
  detached: "Originating session deleted",
};

export function reviewSnapshotOf(detail: PinnedDocDetail): ReviewSnapshot {
  const { doc, provenance } = detail;
  return {
    kind: doc.source_kind,
    docId: doc.id,
    title: doc.title,
    text: detail.text,
    revision: detail.spec?.digest ?? doc.spec_digest ?? doc.snapshot_sha,
    revisionLabel: doc.revision_label,
    status: detail.state,
    snapshotSha: doc.snapshot_sha,
    snapshotTruncated: detail.snapshot_truncated,
    ...(doc.message_id ? { messageId: doc.message_id } : {}),
    ...(detail.spec ? { spec: detail.spec } : {}),
    ...(detail.closed_in ? { closedIn: detail.closed_in } : {}),
    livingSpecTargets: detail.living_spec_targets,
    ...(provenance.machine_id || provenance.branch || provenance.head_sha
      ? {
          provenance: {
            machine: provenance.machine_id ?? "Unknown machine",
            branch: provenance.branch ?? "Unknown branch",
            sha: provenance.head_sha ?? "Unknown commit",
          },
        }
      : {}),
    ...(detail.state !== "live" && detail.diagnostic ? { error: detail.diagnostic } : {}),
  };
}
