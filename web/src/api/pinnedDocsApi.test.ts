import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  checkedDetail,
  createPinnedDoc,
  fetchReviewRecognizers,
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
  const futureDoc = sampleDoc({ source_kind: "future_resource" });
  assert.equal(isKnownPinnedSourceKind(futureDoc.source_kind), false);
  const list = checkedList({ docs: [futureDoc] });
  assert.equal(list.docs.length, 1);
  assert.equal(list.docs[0]?.source_kind, "future_resource");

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

test("plugin resource metadata is admitted", () => {
  const doc = sampleDoc({
    source_kind: "plugin_resource",
    resource_uri: "https://github.com/owner/repo/pull/42",
    resource_plugin_id: "github",
    resource_kind: "github-pr",
    resource_key: "owner/repo/42",
  });
  assert.equal(isKnownPinnedSourceKind(doc.source_kind), true);
  assert.equal(checkedDetail(sampleDetail({ doc })).doc, doc);
});

test("resource presentation and recognizers use the owning session", async () => {
  const original = globalThis.fetch;
  const uri = "https://github.com/owner/repo/issues/42";
  const calls: string[] = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push(String(url));
      if (init?.method === "POST") {
        assert.deepEqual(JSON.parse(String(init.body)), { source: { kind: "resource", uri } });
        return Response.json(
          sampleDetail({ doc: sampleDoc({ source_kind: "plugin_resource", resource_uri: uri }) }),
        );
      }
      return Response.json({ scan_cap_bytes: 65536, recognizers: [] });
    };
    await fetchReviewRecognizers("sess-1");
    await fetchReviewRecognizers("sess-2");
    assert.equal(
      (await createPinnedDoc("sess-1", { source: { kind: "resource", uri } })).doc.resource_uri,
      uri,
    );
    assert.deepEqual(calls, [
      "/api/review-recognizers?session_id=sess-1",
      "/api/review-recognizers?session_id=sess-2",
      "/api/sessions/sess-1/pinned-docs",
    ]);
  } finally {
    globalThis.fetch = original;
  }
});
