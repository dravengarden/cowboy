import { test } from "bun:test";
import assert from "node:assert/strict";
import type { SessionMeta } from "../../protocol";
import { writableSession } from "../tiling/stageModel";
import { resolveApprovalTarget, writableReviewTarget } from "./useReviewTarget";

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

test("delegated child routes approval to Planner, resolves Replace successor, fails closed, and keeps writableSession intact", () => {
  const planner: SessionMeta = { ...origin, id: "sess-planner", title: "Planner" };
  const child: SessionMeta = {
    ...origin,
    id: "sess-child",
    title: "Executor",
    parent_session_id: planner.id,
    parent_relation: "delegation",
    delegation_task_id: "t-rename",
  };
  // General session writability stays true so humans can still steer the Executor directly.
  assert.equal(writableSession(child), true);

  // Approval routes strictly to Planner.
  const direct = resolveApprovalTarget(child.id, [planner, child]);
  assert.equal(direct.targetId, planner.id);
  assert.equal(direct.delegated, true);

  // Replaced Planner resolves through owner-verified continued_from successor.
  const trashedPlanner: SessionMeta = { ...planner, trashed_at_ms: 100 };
  const successor: SessionMeta = {
    ...origin,
    id: "sess-planner-2",
    title: "Planner 2",
    continued_from: planner.id,
  };
  const replaced = resolveApprovalTarget(child.id, [trashedPlanner, successor, child]);
  assert.equal(replaced.targetId, successor.id);
  assert.equal(replaced.delegated, true);

  // Unavailable Planner fails closed and NEVER falls back to writing directly into child.
  const blocked = resolveApprovalTarget(child.id, [trashedPlanner, child]);
  assert.equal(blocked.targetId, undefined);
  assert.equal(blocked.delegated, true);
  assert.equal(blocked.blockedReason, "Planner unavailable");

  // Authoritative server null target also fails closed even if client has a session.
  const serverBlocked = resolveApprovalTarget(child.id, [planner, child], {
    serverTargetId: null,
    serverReason: "Planner unavailable",
    delegated: true,
  });
  assert.equal(serverBlocked.targetId, undefined);
  assert.equal(serverBlocked.blockedReason, "Planner unavailable");
});
