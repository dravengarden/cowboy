import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  checkedDetail,
  checkedList,
  isKnownPinnedSourceKind,
  type PinnedDocDetail,
  type SessionPinnedDoc,
} from "./pinnedDocsApi";

const SHA = "a".repeat(64);

function sampleDoc(overrides: Partial<SessionPinnedDoc> = {}): SessionPinnedDoc {
  return {
    id: "doc-abcd1234",
    owner_user_id: "owner-1",
    session_id: "sess-1",
    presented_by: "agent",
    status: "active",
    source_kind: "workspace_file",
    title: "Design doc",
    title_source: "agent",
    summary: null,
    change_id: null,
    workspace_path: "docs/design.md",
    message_id: null,
    draft_id: null,
    machine_id: "hawk",
    branch: "main",
    worktree_head_sha: "1234567",
    closed_commit_sha: null,
    revision_label: "r1",
    spec_digest: null,
    snapshot_sha: SHA,
    previous_snapshot_sha: null,
    promoted_to_sidebar: false,
    sidebar_folder_id: "",
    trashed_at_ms: null,
    card_id: null,
    card_event_seq: null,
    request_feedback: true,
    created_at_ms: 1,
    updated_at_ms: 2,
    ...overrides,
  };
}

function sampleDetail(overrides: Partial<PinnedDocDetail> = {}): PinnedDocDetail {
  return {
    doc: sampleDoc(),
    state: "live",
    text: "# Hello\n",
    previous_text: null,
    snapshot_truncated: false,
    disk_changed: false,
    provenance: { machine_id: "hawk", branch: "main", head_sha: "1234567" },
    spec: null,
    closed_in: null,
    living_spec_targets: [],
    originating_session_status: "running",
    diagnostic: null,
    ...overrides,
  };
}

test("unknown future source_kind and state degrade safely to read-only", () => {
  const futureDoc = sampleDoc({ source_kind: "plugin_resource" });
  assert.equal(isKnownPinnedSourceKind(futureDoc.source_kind), false);
  const list = checkedList({ docs: [futureDoc] });
  assert.equal(list.docs.length, 1);
  assert.equal(list.docs[0]?.source_kind, "plugin_resource");

  const detail = checkedDetail({
    ...sampleDetail({ doc: futureDoc }),
    state: "future_lifecycle" as PinnedDocDetail["state"],
  });
  assert.equal(detail.state, "unavailable");
  assert.match(detail.diagnostic ?? "", /Unsupported document state/);

  assert.throws(
    () => checkedDetail({ ...sampleDetail(), state: "" as PinnedDocDetail["state"] }),
    /invalid pinned document snapshot/,
  );
});
