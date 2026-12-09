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

test("child grouping is reused for both snapshot identities and rebuilt when either changes", () => {
  const parent: SessionMeta = { id: "parent", title: "parent", provider: "codex", cwd: "/", status: "busy" };
  const child: SessionMeta = { ...parent, id: "child", parent_session_id: parent.id };
  let scans = 0;
  const sessions = [parent, child];
  Object.defineProperty(sessions, "map", {
    get() {
      scans++;
      return Array.prototype.map;
    },
  });
  const state = {
    sessions,
    sessionsById: new Map([[parent.id, parent], [child.id, child]]),
    sessionFolders: { folders: [], placement: {} },
  } as State;
  const signature = (snapshot: State) => peerWatchSignature(snapshot, parent.id, "[]", []);
  const before = signature(state);
  assert.equal(scans, 1);
  assert.equal(signature({ ...state }), before);
  assert.equal(scans, 1);
  assert.equal(signature({ ...state, sessionFolders: { ...state.sessionFolders } }), before);
  assert.equal(scans, 2);
  const detached = { ...child, sidebar_detached: true };
  assert.equal(signature({ ...state, sessions: [parent, detached] }), "[]");
  assert.equal(signature(state), before);
  assert.equal(scans, 2);
});
