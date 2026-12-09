import { test } from "bun:test";
import assert from "node:assert/strict";
import type { SessionMeta } from "../../protocol";
import { writableReviewTarget } from "./useReviewTarget";

const origin: SessionMeta = {
  id: "sess-origin",
  title: "Owner",
  cwd: "/workspace",
  provider: "codex",
  status: "running",
};

test("standalone approvals need the exact writable originating session", () => {
  assert.equal(writableReviewTarget(origin.id, undefined), false);
  assert.equal(writableReviewTarget(undefined, origin), false);
  assert.equal(writableReviewTarget("sess-notes", origin), false);
  for (const status of ["running", "starting", "busy", "exited", "crashed", "interrupted"] as const)
    assert.equal(writableReviewTarget(origin.id, { ...origin, status }), true, status);
  for (const patch of [
    { closing: true },
    { trashed_at_ms: 0 },
    { system: true },
    { execution_binding: { schema: 1, phase: "managed_child", parent_session_id: "parent" } },
    { execution_binding: { schema: 1, managed: { parent_session_id: "parent" } } },
  ]) {
    const unavailable = { ...origin, ...patch };
    assert.equal(writableReviewTarget(origin.id, unavailable), false);
    assert.equal(
      writableReviewTarget(origin.id, unavailable, true),
      false,
      "a fixture cannot override a real refusal",
    );
  }
  assert.equal(writableReviewTarget(origin.id, undefined, true), true);
  assert.equal(writableReviewTarget(undefined, undefined, true), false);
  assert.equal(writableReviewTarget(origin.id, origin, false), false);
});
