import type { PinnedDocDetail, SessionPinnedDoc } from "../api/pinnedDocsApi";

export const PIN_SESSION = "fixture-pin-session";
export const PIN_FOLDER = "fixture-pin-folder";
export const PIN_ID = "doc-a1b2c3d4";
export const PIN_TEXT = "# Canonical plan\n\nReview this exact proposal.";
export function pinnedDoc(overrides: Partial<SessionPinnedDoc> = {}): SessionPinnedDoc {
  return {
    id: PIN_ID,
    owner_user_id: "fixture",
    session_id: PIN_SESSION,
    presented_by: "agent",
    status: "active",
    source_kind: "session_message",
    title: "Pinned review proposal",
    title_source: "agent",
    summary: "Agent's short summary",
    change_id: null,
    workspace_path: null,
    message_id: "message-one",
    draft_id: null,
    machine_id: "fixture-machine",
    branch: "fixture-branch",
    worktree_head_sha: "a".repeat(40),
    closed_commit_sha: null,
    revision_label: "Revision 1",
    spec_digest: null,
    snapshot_sha: "b".repeat(64),
    previous_snapshot_sha: null,
    promoted_to_sidebar: true,
    sidebar_folder_id: PIN_FOLDER,
    trashed_at_ms: null,
    card_id: null,
    card_event_seq: null,
    created_at_ms: 100,
    updated_at_ms: 100,
    ...overrides,
  };
}

export function pinnedDetail(
  doc = pinnedDoc(),
  overrides: Partial<PinnedDocDetail> = {},
): PinnedDocDetail {
  return {
    doc,
    state: "live",
    text: PIN_TEXT,
    previous_text: null,
    snapshot_truncated: false,
    disk_changed: false,
    provenance: { machine_id: doc.machine_id, branch: doc.branch, head_sha: doc.worktree_head_sha },
    spec: null,
    closed_in: null,
    living_spec_targets: [],
    originating_session_status: "exited",
    diagnostic: null,
    ...overrides,
  };
}
