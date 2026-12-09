import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  approvalDisabledReason,
  approvalPrompt,
  quickApprovalMatches,
  reviewDocumentKey,
  reviewStatus,
  sameReviewSnapshot,
  type DocReviewStatus,
  type ReviewSnapshot,
} from "./reviewSnapshot";
import type { SpecFileSnapshot } from "../../api/specReviewApi";

const path = "specs/changes/chg-k9m2p4-reader/spec.md";
const digest = "sha256:" + "a".repeat(64);
const spec: SpecFileSnapshot = {
  path,
  text: "# Spec\n",
  digest,
  blob_oid: "a".repeat(40),
  truncated: false,
  spec_meta: { id: "chg-k9m2p4", title: "Reader", areas: [], targets: [], kind: "feature" },
  derived_state: "Draft",
  approved_blob: null,
};
const snapshot: ReviewSnapshot = { revision: digest, text: spec.text, truncated: false, spec };

test("approval uses the pinned server digest, never the content/annotation hash", () => {
  assert.equal(
    approvalPrompt(path, snapshot, "en"),
    `Approved ${path} (digest: ${digest}).\nRun \`vasco spec approve chg-k9m2p4 --digest=${digest}\`, commit the approval checkpoint, and proceed with implementation.`,
  );
  assert.match(
    approvalPrompt(path, snapshot, "zh"),
    /Reviewed via verified Chinese machine translation of canonical EN digest sha256:/,
  );
  assert.equal(approvalPrompt(path, { revision: "local", text: "local" }, "en"), "");
});
test("new disk metadata digest, truncated, closed, unavailable and ZH-unverified all fail closed", () => {
  const guard = { path, snapshot, stale: false, mode: "en" as const, translationsVerified: false };
  assert.equal(approvalDisabledReason(guard), undefined);
  assert.equal(
    sameReviewSnapshot(snapshot, {
      ...snapshot,
      spec: { ...spec, digest: "sha256:" + "b".repeat(64) },
    }),
    false,
  );
  assert.equal(sameReviewSnapshot(snapshot, { ...snapshot, text: "changed" }), false);
  for (const overrides of [
    { stale: true },
    { snapshot: { ...snapshot, truncated: true } },
    { snapshot: { ...snapshot, closedIn: "b".repeat(40) } },
    { error: "Unavailable" },
    { mode: "zh" as const },
    { snapshot: { ...snapshot, spec: { ...spec, digest: null } } },
    { snapshot: { ...snapshot, spec: { ...spec, path: "other" } } },
  ])
    assert.ok(approvalDisabledReason({ ...guard, ...overrides }));
  assert.equal(approvalDisabledReason({ ...guard, mode: "bilingual" }), undefined);
  assert.equal(
    approvalDisabledReason({ ...guard, mode: "zh", translationsVerified: true }),
    undefined,
  );
});

test("all five non-live states lock approval even while live reviewed bytes are retained", () => {
  const guard = { path, snapshot, stale: false, mode: "en" as const, translationsVerified: true };
  assert.equal(reviewStatus(snapshot), "live");
  assert.equal(approvalDisabledReason(guard), undefined);
  const states: DocReviewStatus[] = [
    "unavailable",
    "closed_in_git",
    "removed",
    "deleted_draft",
    "detached",
  ];
  for (const status of states) {
    const nonLive = { ...snapshot, status };
    assert.equal(reviewStatus(nonLive), status);
    assert.ok(approvalDisabledReason({ ...guard, snapshot: nonLive }), status);
    assert.ok(approvalDisabledReason({ ...guard, currentStatus: status }), status);
    assert.ok(
      approvalDisabledReason({ ...guard, snapshot: nonLive, currentStatus: "live" }),
      status,
    );
    assert.equal(sameReviewSnapshot(snapshot, nonLive), false);
  }
  assert.equal(reviewStatus({ ...snapshot, error: "Offline" }), "unavailable");
  assert.equal(reviewStatus({ ...snapshot, closedIn: "c".repeat(40) }), "closed_in_git");
  assert.equal(sameReviewSnapshot(snapshot, { ...snapshot, status: "live" }), true);
  assert.match(
    approvalDisabledReason({ ...guard, snapshot: { ...snapshot, snapshotTruncated: true } })!,
    /truncated/i,
  );
  assert.match(
    approvalDisabledReason({
      ...guard,
      snapshot: { ...snapshot, spec: { ...spec, truncated: true } },
    })!,
    /truncated/i,
  );
});

test("non-Vasco pinned messages bind the approval to doc, message, title and revision label", () => {
  const plan: ReviewSnapshot = {
    kind: "session_message",
    text: "A plan",
    revision: "sha256:" + "b".repeat(64),
    revisionLabel: "Revision 3",
    docId: "doc-k9m2p4vt",
    messageId: "msg-1",
    title: "Reader plan",
  };
  const ref = "reply:msg-1";
  const guard = {
    path: ref,
    snapshot: plan,
    stale: false,
    mode: "en" as const,
    translationsVerified: false,
  };
  assert.equal(approvalDisabledReason(guard), undefined);
  assert.equal(
    approvalPrompt(ref, plan, "en"),
    'Approved pinned plan "Reader plan" (Revision 3, ref: doc-k9m2p4vt / msg-1). Proceed with implementation.',
  );
  for (const incomplete of [
    { ...plan, docId: "" },
    { ...plan, messageId: "" },
    { ...plan, title: "" },
  ]) {
    assert.ok(approvalDisabledReason({ ...guard, snapshot: incomplete }));
    assert.equal(approvalPrompt(ref, incomplete, "en"), "");
  }
  assert.equal(sameReviewSnapshot(plan, { ...plan, revisionLabel: "Revision 4" }), false);
  assert.equal(sameReviewSnapshot(plan, { ...plan, messageId: "msg-2" }), false);
  assert.equal(sameReviewSnapshot(plan, { ...plan, snapshotSha: "changed" }), false);
  assert.equal(
    approvalPrompt("plan.md", { text: "plan", revision: "rev" }, "en"),
    "Approved plan.md @ rev",
  );
});

test("reader identity follows the pin across detachment, not the mutable session/path", () => {
  const id = "doc-k9m2p4vt";
  assert.equal(
    reviewDocumentKey(id, "sess-a", "plan.md"),
    reviewDocumentKey(id, null, "renamed.md"),
  );
  assert.notEqual(
    reviewDocumentKey(id, null, "plan.md"),
    reviewDocumentKey("doc-k9m2p4vw", null, "plan.md"),
  );
  assert.notEqual(
    reviewDocumentKey(undefined, "sess-a", "plan.md"),
    reviewDocumentKey(undefined, "sess-b", "plan.md"),
  );
});

test("quick approval confirms only the original session, reviewed bytes and canonical prompt", () => {
  const intent = {
    sessionId: "sess-origin",
    path,
    snapshot,
    prompt: approvalPrompt(path, snapshot, "en"),
    operationId: "confirmation-operation",
  };
  assert.equal(quickApprovalMatches(intent, intent.sessionId, path, snapshot, "en"), true);
  assert.equal(quickApprovalMatches(intent, "sess-notes", path, snapshot, "en"), false);
  assert.equal(quickApprovalMatches(intent, intent.sessionId, "other.md", snapshot, "en"), false);
  for (const next of [
    { ...snapshot, status: "unavailable" as const },
    { ...snapshot, text: "changed", revision: "changed" },
    { ...snapshot, spec: { ...spec, digest: "sha256:" + "b".repeat(64) } },
    { ...snapshot, snapshotTruncated: true },
  ])
    assert.equal(quickApprovalMatches(intent, intent.sessionId, path, next, "en"), false);
  assert.equal(quickApprovalMatches(intent, intent.sessionId, path, snapshot, "zh"), false);
});
