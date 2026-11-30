import assert from "node:assert/strict";
import { lstat, mkdtemp, rm, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { dirname } from "node:path";
import test from "node:test";
import { startModBridge } from "./mod-bridge.mjs";
import { SpentCalls } from "./mod-bridge-ledger.mjs";

function post(bridge, path, value, token = bridge.token) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: bridge.socketPath,
        path,
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      },
      (res) => {
        const chunks = [];
        res.on("data", (data) => chunks.push(data));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body: JSON.parse(Buffer.concat(chunks)),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(value));
  });
}

test("private socket authenticates before dispatch and refuses duplicate effects", async (t) => {
  const calls = [];
  let finish;
  const bridge = await startModBridge({
    async nativeCall(name, input) {
      calls.push({ name, input });
      return await new Promise((resolve) => (finish = resolve));
    },
  });
  t.after(() => bridge.close());
  assert.equal((await lstat(dirname(bridge.socketPath))).mode & 0o777, 0o700);
  assert.equal((await lstat(bridge.socketPath)).mode & 0o777, 0o600);
  const call = { id: "toolu_once", tool: "Bash", input: { command: "effect" } };
  assert.equal((await post(bridge, "/tool", call, "wrong")).status, 403);
  assert.equal((await post(bridge, "/tool", { ...call, tool: "Agent" })).status, 400);
  assert.equal((await post(bridge, "/ready", {})).body.ready, true);
  assert.equal(calls.length, 0);
  const pending = post(bridge, "/tool", call);
  while (!finish) await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await post(bridge, "/tool", call)).status, 409);
  finish({ result: { stdout: "done", stderr: "", interrupted: false } });
  assert.equal((await pending).body.result.stdout, "done");
  assert.equal((await post(bridge, "/tool", call)).status, 409);
  assert.deepEqual(calls, [{ name: "Bash", input: call.input }]);
});

test("long sessions pass the former lifetime limit without permitting old effects to replay", async () => {
  let effects = 0;
  const bridge = await startModBridge({
    async nativeCall(_tool, input) {
      effects++;
      if (input.command === "lost") throw new Error("lost result after effect");
      return { result: { stdout: "ok" } };
    },
    async runHook() {
      effects++;
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  });
  const call = (id) => ({ id, tool: "Bash", input: { command: "effect" } });
  try {
    await post(bridge, "/cancel", { id: "cancelled_before_admission" });
    await post(bridge, "/tool", { ...call("lost_result"), input: { command: "lost" } });
    for (let i = 0; i < 16400; i++) {
      const hook = i % 2 === 0;
      const result = await post(
        bridge,
        hook ? "/hook" : "/tool",
        hook ? { id: `long_${i}`, command: "guard", input: {}, timeout: 1 } : call(`long_${i}`),
      );
      assert.equal(result.status, 200, `request ${i}: ${JSON.stringify(result.body)}`);
      assert.ok(hook ? result.body.hook : result.body.result);
    }
    assert.equal((await post(bridge, "/tool", call("long_0"))).body.code, "duplicate_call");
    assert.equal((await post(bridge, "/tool", call("lost_result"))).body.code, "duplicate_call");
    assert.equal(
      (await post(bridge, "/tool", call("cancelled_before_admission"))).body.code,
      "call_cancelled",
    );
    assert.equal(effects, 16401);
    const files = (await readdir(dirname(bridge.socketPath))).filter((name) =>
      name.startsWith("spent-"),
    );
    assert.ok(files.length <= 256);
    assert.equal((await lstat(`${dirname(bridge.socketPath)}/${files[0]}`)).mode & 0o777, 0o600);
  } finally {
    await bridge.close();
  }
  await assert.rejects(lstat(dirname(bridge.socketPath)), { code: "ENOENT" });
});

test("spent calls spill exactly, keep bounded memory, and refuse missing storage", async () => {
  const directory = await mkdtemp("/tmp/cowboy-ledger-test-");
  try {
    const ledger = new SpentCalls(directory);
    for (let i = 0; i < 5000; i++) assert.equal(ledger.claim(`id_${i}`, "admitted"), undefined);
    assert.equal(ledger.cache.size, 4096);
    assert.equal(ledger.claim("id_0", "admitted"), "admitted");
    assert.equal(ledger.claim("cancelled", "cancelled"), undefined);
    assert.equal(ledger.claim("cancelled", "admitted"), "cancelled");
    ledger.cache.clear();
    await rm(ledger.path("id_0"));
    assert.throws(() => ledger.get("id_0"), { code: "bridge_storage_unavailable" });
    assert.throws(() => ledger.claim("fresh", "admitted"), { code: "bridge_storage_unavailable" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("admission storage failure blocks new effects with a specific safe diagnostic", async () => {
  let effects = 0;
  const bridge = await startModBridge({
    async nativeCall() {
      effects++;
      return { result: {} };
    },
  });
  try {
    const first = { id: "storage_first", tool: "Bash", input: { command: "effect" } };
    await post(bridge, "/tool", first);
    const bucket = (id) => createHash("sha256").update(id).digest("hex").slice(0, 2);
    let counter = 0,
      second = "storage_next_0";
    while (bucket(second) !== bucket(first.id)) second = `storage_next_${++counter}`;
    await rm(`${dirname(bridge.socketPath)}/spent-${bucket(first.id)}`);
    const result = await post(bridge, "/tool", { ...first, id: second });
    assert.equal(result.status, 500);
    assert.equal(result.body.code, "bridge_storage_unavailable");
    assert.equal(effects, 1);
  } finally {
    await bridge.close();
  }
});

test("same-size ledger corruption cannot turn a spent identity into a fresh effect", async () => {
  const directory = await mkdtemp("/tmp/cowboy-ledger-corrupt-");
  try {
    const ledger = new SpentCalls(directory);
    ledger.claim("first", "admitted");
    ledger.cache.clear();
    await writeFile(ledger.path("first"), "\nother\tadmitted\n");
    assert.throws(() => ledger.claim("first", "admitted"), { code: "bridge_storage_unavailable" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the concurrent request limit is temporary and does not consume a refused identity", async () => {
  const pending = [];
  const bridge = await startModBridge(
    {
      nativeCall(_name, input) {
        return input.command === "ready"
          ? { result: {} }
          : new Promise((resolve) => pending.push(resolve));
      },
    },
    { waitMs: 1 },
  );
  const call = (id) => ({ id, tool: "Bash", input: { command: "hold" } });
  try {
    for (let i = 0; i < 32; i++)
      assert.equal((await post(bridge, "/tool", call(`held_${i}`))).status, 202);
    const busy = await post(bridge, "/tool", call("later"));
    assert.equal(busy.status, 409);
    assert.equal(busy.body.code, "bridge_busy");
    for (const resolve of pending) resolve({ result: {} });
    for (let i = 0; i < 32; i++)
      assert.equal((await post(bridge, "/result", { id: `held_${i}` })).status, 200);
    assert.equal(
      (await post(bridge, "/tool", { ...call("later"), input: { command: "ready" } })).status,
      200,
    );
  } finally {
    await bridge.close();
  }
});

test("request saturation and unknown failures keep diagnostics without exposing exception text", async () => {
  const bridge = await startModBridge({
    async runHook({ command }) {
      throw new Error(
        command === "busy" ? "Too many execution requests" : "secret token and project path",
      );
    },
  });
  try {
    for (const [command, code] of [
      ["busy", "execution_request_limit"],
      ["private", "execution_unavailable"],
    ]) {
      const result = await post(bridge, "/hook", { id: command, command, input: {}, timeout: 1 });
      assert.equal(result.body.code, code);
      assert.ok(!JSON.stringify(result).includes("secret token"));
    }
  } finally {
    await bridge.close();
  }
});

test("a failed target result is denied and its admitted identity cannot replay", async () => {
  let effects = 0;
  const bridge = await startModBridge({
    async nativeCall() {
      effects++;
      throw new Error("lost result after effect");
    },
  });
  try {
    const call = {
      id: "toolu_lost",
      tool: "Write",
      input: { file_path: "file", content: "effect" },
    };
    const failed = await post(bridge, "/tool", call);
    assert.equal(failed.status, 200);
    assert.match(failed.body.deny, /inspect state/);
    assert.equal((await post(bridge, "/tool", call)).status, 409);
    assert.equal(effects, 1);
  } finally {
    await bridge.close();
  }
  await assert.rejects(lstat(bridge.socketPath), { code: "ENOENT" });
});

test("long operations are observed under one identity without repeating admission", async (t) => {
  let finish;
  let effects = 0;
  const bridge = await startModBridge(
    {
      nativeCall() {
        effects++;
        return new Promise((resolve) => (finish = resolve));
      },
    },
    { waitMs: 5 },
  );
  t.after(() => bridge.close());
  const call = {
    id: "toolu_long",
    tool: "Bash",
    input: { command: "long effect" },
  };
  assert.deepEqual(await post(bridge, "/tool", call), {
    status: 202,
    body: { pending: call.id },
  });
  assert.equal((await post(bridge, "/tool", call)).status, 409);
  assert.equal((await post(bridge, "/result", { id: call.id })).status, 202);
  finish({ result: { stdout: "done", stderr: "", interrupted: false } });
  assert.equal((await post(bridge, "/result", { id: call.id })).body.result.stdout, "done");
  assert.equal((await post(bridge, "/result", { id: call.id })).status, 409);
  assert.equal(effects, 1);
});

test("Phase 3A: /post-edit uses shared DiagnosticsClient, binds root callId, two-phase acks dedupe, and preserves mixed-worker fallback", async (t) => {
  const writes = new Map();
  const byCallId = new Map();
  let rev = 0;
  let currentTurnState = { supported: true, turnNonce: "nonce-1" };
  let replyMode = "projected";
  let onPostEditCalled = null;
  const recordWrite = (
    relPath,
    lf,
    { callId = null, owner = null, turnNonce = currentTurnState?.turnNonce ?? null } = {},
  ) => {
    const rec = {
      absPath: `/repo/${relPath}`,
      relPath,
      expectedLfSha256: lf,
      rev: ++rev,
      owner,
      callId,
      turnNonce,
    };
    writes.set(relPath, rec);
    if (callId) byCallId.set(callId, rec);
  };
  const tools = {
    state: { binding: "binding-1" },
    lastWriteFor: (relPath) => writes.get(relPath) ?? null,
    writeForCallId: (callId) => byCallId.get(callId) ?? null,
  };
  const diagnostics = {
    async postEdit(params) {
      if (onPostEditCalled) await onPostEditCalled(params);
      if (replyMode === "unsupported") return { state: "refused", reason: "unsupported" };
      return {
        state: "projected",
        matchesExpected: true,
        payload: {
          deliver: true,
          files: [
            {
              path: params.path,
              state: "document_current",
              comparison: { state: "complete", introduced: 1, resolved: 0, escalated: 0 },
              diagnostics: [{ severity: "error", line: 3, column: 2, message: "type mismatch" }],
            },
          ],
          truncated: false,
        },
      };
    },
  };
  const bridge = await startModBridge(tools, {
    diagnostics,
    readTurnNonce: () => currentTurnState,
  });
  t.after(() => bridge.close());

  // Path traversal rejected.
  assert.equal((await post(bridge, "/post-edit", { path: "../escape.rs" })).status, 400);
  // Untracked path signals fallback.
  assert.deepEqual((await post(bridge, "/post-edit", { path: "src/untracked.rs" })).body, {
    handled: false,
    note: null,
  });

  // M22: Tracked write reserves dedupe until /post-edit-ack; delivered=false releases it, delivered=true commits it.
  recordWrite("src/a.rs", "a".repeat(64), { callId: "root-edit-1" });
  const first = await post(bridge, "/post-edit", { path: "src/a.rs", callId: "root-edit-1" });
  assert.equal(first.status, 200);
  assert.equal(first.body.handled, true);
  assert.ok(first.body.note.includes("<system-reminder>"));
  assert.ok(first.body.note.includes("type mismatch"));
  assert.equal(typeof first.body.ackToken, "string");
  // While unacked, duplicate is held back; releasing with delivered=false allows retry!
  assert.deepEqual(
    (await post(bridge, "/post-edit", { path: "src/a.rs", callId: "root-edit-1" })).body,
    { handled: true, note: null },
  );
  assert.equal(
    (await post(bridge, "/post-edit-ack", { ackToken: first.body.ackToken, delivered: false }))
      .status,
    200,
  );
  const redelivered = await post(bridge, "/post-edit", { path: "src/a.rs", callId: "root-edit-1" });
  assert.ok(redelivered.body.note?.includes("type mismatch"));
  assert.equal(
    (await post(bridge, "/post-edit-ack", { ackToken: redelivered.body.ackToken, delivered: true }))
      .status,
    200,
  );
  const dup = await post(bridge, "/post-edit", { path: "src/a.rs", callId: "root-edit-1" });
  assert.deepEqual(dup.body, { handled: true, note: null });

  // M21: Intervening subagent write to same path before /post-edit rejects root's stale edit receipt.
  recordWrite("src/shared.rs", "1".repeat(64), { callId: "root-shared-1" });
  recordWrite("src/shared.rs", "2".repeat(64), { callId: "sub-shared-1", owner: "agent-sub-1" });
  const subStolen = await post(bridge, "/post-edit", {
    path: "src/shared.rs",
    callId: "root-shared-1",
  });
  assert.deepEqual(subStolen.body, { handled: true, note: null });

  // Superseding write during in-flight diagnostics suppresses stale note.
  recordWrite("src/b.rs", "b".repeat(64), { callId: "root-b-1" });
  onPostEditCalled = () => {
    recordWrite("src/b.rs", "c".repeat(64), { callId: "root-b-2" });
  };
  const superseded = await post(bridge, "/post-edit", { path: "src/b.rs", callId: "root-b-1" });
  assert.deepEqual(superseded.body, { handled: true, note: null });
  onPostEditCalled = null;

  // M20: Retained pre-3A worker (supported=false, turnNonce=null) falls back to code.post_edit.
  currentTurnState = { supported: false, turnNonce: null };
  assert.deepEqual(
    (await post(bridge, "/post-edit", { path: "src/b.rs", callId: "root-b-2" })).body,
    { handled: false, note: null },
  );

  // M20: Supported 3A worker whose turn already ended suppresses delivery cleanly without fallback.
  currentTurnState = { supported: true, turnNonce: null };
  assert.deepEqual(
    (await post(bridge, "/post-edit", { path: "src/b.rs", callId: "root-b-2" })).body,
    { handled: true, note: null },
  );

  // Unsupported worker reply signals handled: false for legacy fallback.
  currentTurnState = { supported: true, turnNonce: "nonce-2" };
  recordWrite("src/b.rs", "d".repeat(64), { callId: "root-b-3" });
  replyMode = "unsupported";
  const unsup = await post(bridge, "/post-edit", { path: "src/b.rs", callId: "root-b-3" });
  assert.deepEqual(unsup.body, { handled: false, note: null });
});

test("F15: /post-edit refuses to pair a write admitted in turn A with turn B's nonce", async (t) => {
  const writes = new Map();
  const byCallId = new Map();
  let rev = 0;
  let currentTurnState = { supported: true, turnNonce: "nonce-turn-a" };
  let diagnosticsCalls = 0;
  const tools = {
    state: { binding: "binding-f15" },
    async nativeCall(tool, input, call) {
      if (tool === "Write") {
        const rec = {
          absPath: `/repo/${input.path}`,
          relPath: input.path,
          expectedLfSha256: "f".repeat(64),
          rev: ++rev,
          owner: call.owner ?? null,
          callId: call.id,
          turnNonce: call.turnNonce ?? null,
        };
        writes.set(input.path, rec);
        byCallId.set(call.id, rec);
      }
      return { ok: true };
    },
    lastWriteFor: (relPath) => writes.get(relPath) ?? null,
    writeForCallId: (callId) => byCallId.get(callId) ?? null,
  };
  const diagnostics = {
    async postEdit() {
      diagnosticsCalls += 1;
      return {
        state: "projected",
        matchesExpected: true,
        payload: {
          deliver: true,
          files: [
            {
              path: "src/stale.rs",
              state: "document_current",
              comparison: { state: "complete", introduced: 1, resolved: 0, escalated: 0 },
              diagnostics: [{ severity: "error", line: 1, column: 1, message: "err" }],
            },
          ],
          truncated: false,
        },
      };
    },
  };
  const bridge = await startModBridge(tools, {
    diagnostics,
    readTurnNonce: () => currentTurnState,
  });
  t.after(() => bridge.close());

  const toolRes = await post(bridge, "/tool", {
    id: "call-turn-a",
    tool: "Write",
    input: { path: "src/stale.rs" },
  });
  assert.equal(toolRes.status, 200);
  assert.equal(byCallId.get("call-turn-a")?.turnNonce, "nonce-turn-a");

  currentTurnState = { supported: true, turnNonce: "nonce-turn-b" };
  const peRes = await post(bridge, "/post-edit", { path: "src/stale.rs", callId: "call-turn-a" });
  assert.equal(peRes.status, 200);
  assert.deepEqual(peRes.body, { handled: true, note: null });
  assert.equal(
    diagnosticsCalls,
    0,
    "old turn A write must never trigger diagnostics under turn B's nonce",
  );
});

test("R3-F4: owned subagent tool skips nonce I/O and registers owner synchronously for /agent-stop", async (t) => {
  const registeredOwners = new Map();
  let cancelledOwners = [];
  let nonceReads = 0;
  let releaseTool;
  const tools = {
    state: { binding: "binding-r3f4" },
    nativeCall(_tool, _input, call) {
      registeredOwners.set(call.id, call.owner ?? null);
      return new Promise((resolve) => {
        releaseTool = () => resolve({ ok: true });
      });
    },
    async cancelOwner(agentId) {
      cancelledOwners.push(agentId);
      const matching = [...registeredOwners.entries()]
        .filter(([, owner]) => owner === agentId)
        .map(([id]) => id);
      if (matching.length > 0 && releaseTool) releaseTool();
      return matching;
    },
    async cancelCall() {
      return [];
    },
  };
  const bridge = await startModBridge(tools, {
    waitMs: 50,
    // Slow/never-resolving nonce reader must NOT delay owned subagent registration.
    readTurnNonce: () => {
      nonceReads += 1;
      return new Promise(() => {});
    },
  });
  t.after(() => bridge.close());

  const toolPending = await post(bridge, "/tool", {
    id: "sub-call-1",
    tool: "Bash",
    owner: "agent-sub-42",
    input: { command: "sleep 10" },
  });
  assert.equal(toolPending.status, 202);
  assert.equal(nonceReads, 0, "owned subagent tool must not wait on readTurnNonce");
  assert.equal(
    registeredOwners.get("sub-call-1"),
    "agent-sub-42",
    "owned subagent call must register owner synchronously before /tool returns",
  );

  const stopRes = await post(bridge, "/agent-stop", { agentId: "agent-sub-42" });
  assert.equal(stopRes.status, 200);
  assert.deepEqual(cancelledOwners, ["agent-sub-42"]);
});

test("R3-F11: /post-edit suppresses note when a superseding edit commits during the second nonce read", async (t) => {
  const writes = new Map();
  const byCallId = new Map();
  let rev = 0;
  const recordWrite = (relPath, sha, { callId, owner = null } = {}) => {
    const rec = {
      absPath: `/repo/${relPath}`,
      relPath,
      expectedLfSha256: sha,
      rev: ++rev,
      owner,
      callId,
      turnNonce: "nonce-same",
    };
    writes.set(relPath, rec);
    if (callId) byCallId.set(callId, rec);
  };
  const tools = {
    state: { binding: "binding-r3f11" },
    lastWriteFor: (relPath) => writes.get(relPath) ?? null,
    writeForCallId: (callId) => byCallId.get(callId) ?? null,
  };
  const diagnostics = {
    async postEdit() {
      return {
        state: "projected",
        matchesExpected: true,
        payload: {
          deliver: true,
          files: [
            {
              path: "src/race.rs",
              state: "document_current",
              comparison: { state: "complete", introduced: 1, resolved: 0, escalated: 0 },
              diagnostics: [{ severity: "error", line: 1, column: 1, message: "stale err" }],
            },
          ],
          truncated: false,
        },
      };
    },
  };
  let nonceReadCount = 0;
  const bridge = await startModBridge(tools, {
    diagnostics,
    async readTurnNonce() {
      nonceReadCount += 1;
      if (nonceReadCount === 2) {
        // Superseding write commits DURING the post-diagnostics nonce read
        // while the turn nonce itself stays unchanged!
        recordWrite("src/race.rs", "2".repeat(64), { callId: "root-edit-2" });
      }
      return { supported: true, turnNonce: "nonce-same" };
    },
  });
  t.after(() => bridge.close());

  recordWrite("src/race.rs", "1".repeat(64), { callId: "root-edit-1" });
  const res = await post(bridge, "/post-edit", { path: "src/race.rs", callId: "root-edit-1" });
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.body,
    { handled: true, note: null },
    "R3-F11: note for superseded edit must be suppressed even when turnNonce is unchanged",
  );
});

test("R4-F3 + R4-F11: stopped agent cancels owned /hook before runHook and /cancel during root nonce read never leaks tools.calls", async (t) => {
  const callsMap = new Map();
  let runHookCalls = 0;
  let cancelCallCalls = 0;
  let releaseNonce;
  const dir = await mkdtemp("/tmp/cowboy-hook-r4-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const transcriptPath = `${dir}/t.jsonl`;
  await writeFile(transcriptPath, '{"ok":true}\n');

  const tools = {
    calls: callsMap,
    beginPendingCall(id, owner) {
      callsMap.set(id, { cancelled: false, owner, processes: new Set() });
    },
    isCallCancelled(id) {
      return Boolean(callsMap.get(id)?.cancelled);
    },
    releasePendingCall(id) {
      callsMap.delete(id);
    },
    async cancelOwner(agentId) {
      for (const entry of callsMap.values()) {
        if (entry.owner === agentId) entry.cancelled = true;
      }
      return [];
    },
    async cancelCall(id) {
      cancelCallCalls += 1;
      callsMap.set(id, { cancelled: true, processes: new Set() });
      return [];
    },
    async cancelDiscarded() {
      return [];
    },
    async runHook() {
      runHookCalls += 1;
      return { exitCode: 0, stdout: "", stderr: "" };
    },
    async nativeCall() {
      throw new Error("should not be called");
    },
  };
  const bridge = await startModBridge(tools, {
    transcriptRoot: dir,
    readTurnNonce: () => new Promise((resolve) => (releaseNonce = resolve)),
  });
  t.after(() => bridge.close());

  // R4-F11: Cancel root tool call during readTurnNonce -> no tools.cancelCall leak!
  const rootPending = post(bridge, "/tool", {
    id: "root_nonce_cancel",
    tool: "Bash",
    input: { command: "echo hi" },
  });
  while (!releaseNonce) await new Promise((r) => setImmediate(r));
  assert.equal((await post(bridge, "/cancel", { id: "root_nonce_cancel" })).status, 200);
  assert.equal(cancelCallCalls, 0, "R4-F11: must not call tools.cancelCall before dispatch");
  assert.equal(callsMap.size, 0, "R4-F11: must not leak entry in tools.calls");
  releaseNonce({ supported: true, turnNonce: "nonce-1" });
  const rootRes = await rootPending;
  assert.equal(rootRes.body.code, "call_cancelled");
  assert.equal(callsMap.size, 0);

  // R4-F3: Stop agent while owned /hook is preparing transcripts -> runHook never starts!
  const hookPending = post(bridge, "/hook", {
    id: "owned_hook_stop",
    owner: "agent_r4f3",
    command: "echo mutate",
    input: {},
    timeout: 10,
    transcriptPath,
  });
  // Wait until beginPendingCall registered hook ownership synchronously on /hook admission.
  while (!callsMap.has("owned_hook_stop")) await new Promise((r) => setImmediate(r));
  assert.equal((await post(bridge, "/agent-stop", { agentId: "agent_r4f3" })).status, 200);
  const hookRes = await hookPending;
  assert.equal(hookRes.body.code, "call_cancelled");
  assert.equal(runHookCalls, 0, "R4-F3: cancelled owned hook must not call runHook");
  assert.equal(callsMap.size, 0, "R4-F3: cancelled hook entry must be cleaned up");

  // R5-M2: Delayed owned /tool or /hook arriving AFTER /agent-stop is fenced
  // until /agent-resume clears the owner fence.
  const lateRes = await post(bridge, "/tool", {
    id: "late_after_stop",
    owner: "agent_r4f3",
    tool: "Bash",
    input: { command: "echo late" },
  });
  assert.equal(lateRes.body.code, "call_cancelled");

  // R5-M1: Aborted /agent-complete cancels tool-layer owner synchronously BEFORE
  // awaiting completeAgent persistence.
  let releaseComplete;
  let ownerCancelledBeforeComplete = false;
  let completeEntered = false;
  tools.completeAgent = () => {
    completeEntered = true;
    ownerCancelledBeforeComplete = Boolean(callsMap.get("live_hook_m1")?.cancelled);
    return new Promise((resolve) => (releaseComplete = () => resolve(true)));
  };
  tools.resumeAgent = async () => true;
  assert.equal((await post(bridge, "/agent-resume", { agentId: "agent_m1" })).status, 200);
  callsMap.set("live_hook_m1", { cancelled: false, owner: "agent_m1", processes: new Set() });
  const completeReq = post(bridge, "/agent-complete", {
    agentId: "agent_m1",
    answer: "",
    reason: "aborted",
    isAborted: true,
  });
  while (!completeEntered) await new Promise((r) => setImmediate(r));
  assert.equal(
    ownerCancelledBeforeComplete,
    true,
    "R5-M1: tool-layer cancelOwner must run synchronously before completeAgent persistence",
  );
  releaseComplete();
  assert.equal((await completeReq).status, 200);
});
