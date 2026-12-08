import { buildTaskSummaries, reconcileWatchAttention } from "./backgroundTaskSummaries";
import { test } from "bun:test";
import assert from "node:assert/strict";
import { peerWatchSignature } from "./usePeerWatches";
import type { State } from "./store";
import type { SessionMeta } from "./protocol";
import type { PeerWatch } from "./api/peerWatchesApi";

test("detached watched target status and full approval ID invalidate the watch signature", () => {
  const child: SessionMeta = {
    id: "child-long",
    title: "child",
    provider: "codex",
    cwd: "/",
    status: "busy",
    sidebar_detached: true,
  };
  const watch = { target: child.id } as PeerWatch;
  const state = {
    sessions: [child],
    sessionsById: new Map([[child.id, child]]),
    sessionFolders: { folders: [], placement: {} },
  } as State;
  const signature = (calls: string) => peerWatchSignature(state, "parent", calls, [watch]);
  const before = signature("[]");
  assert.notEqual(signature('["child-long"]'), before);
  child.status = "exited";
  assert.notEqual(signature("[]"), before);
});

test("only live metadata reconciles stale watch waits; offline remains offline", () => {
  const target: SessionMeta = {
    id: "child",
    title: "child",
    provider: "codex",
    cwd: "/",
    status: "busy",
  };
  const watch: PeerWatch = {
    sender: "parent",
    target: "child",
    prompt: "brief",
    kind: "create",
    started_at_ms: 1,
    state: "running",
    attention: "approval",
    last_reminder: null,
    preset: null,
  };
  const calls = new Set<string>();
  assert.equal(reconcileWatchAttention(watch, target, false, calls), watch);
  const cleared = reconcileWatchAttention(watch, target, true, calls);
  assert.equal(cleared.attention, null);
  assert.equal(
    reconcileWatchAttention(cleared, target, true, new Set(["child"])).attention,
    "approval",
  );
  assert.equal(
    reconcileWatchAttention({ ...watch, attention: "offline" }, target, true, calls).attention,
    "offline",
  );
  const [summary] = buildTaskSummaries({
    subagents: [],
    calls: [],
    approval: null,
    pending: [],
    watches: [cleared],
    watchTargets: [target],
  });
  assert.equal(summary?.group, "active");
  assert.equal(summary?.chip, "Running");
});
