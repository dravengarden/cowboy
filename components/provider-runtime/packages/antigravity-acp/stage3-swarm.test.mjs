import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Extensions } from "./extensions.mjs";
import { Facade } from "./facade.mjs";
import { readDescriptor } from "./launch.mjs";
import { planToolPolicy } from "./plan-gate.mjs";
import { presentToolCall } from "./presentation.mjs";

function makeDescriptorFile(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cowboy-swarm-desc-"));
  const file = join(dir, "descriptor.json");
  const base = {
    schema: 1,
    endpoint: "unix:///tmp/cowboy-swarm-test.sock",
    bearer_token: "a".repeat(64),
    binding: {
      schema: 1,
      environment: { id: "env-1" },
      workspace: { cwd: "/workspace/repo" },
    },
    ...extra,
  };
  writeFileSync(file, JSON.stringify(base));
  chmodSync(file, 0o600);
  return { dir, file };
}

function makeFacade({
  cowboySwarm = false,
  swarmPolicy = undefined,
  extraTools = [],
  onCall = undefined,
} = {}) {
  const calls = [];
  const connection = {
    descriptor: { binding: { workspace: { cwd: "/workspace/repo" } } },
    info: { shell: { path: "/bin/bash" } },
    async call(method, params, options) {
      if (typeof options?.beforeSend === "function") options.beforeSend();
      calls.push({ method, params });
      if (onCall) return await onCall(method, params);
      return { content: [{ type: "text", text: JSON.stringify({ state: "ok", value: {} }) }] };
    },
  };
  const facade = new Facade(connection, {
    root: "/workspace/repo",
    shell: "/bin/bash",
    swarmPolicy,
  });
  facade.extensions = new Extensions({
    tools: [
      {
        name: "cowboy_status",
        server: "cowboy",
        tool: "cowboy_status",
        inputSchema: { type: "object" },
      },
      {
        name: "cowboy_read",
        server: "cowboy",
        tool: "cowboy_read",
        inputSchema: { type: "object" },
      },
      {
        name: "cowboy_execute",
        server: "cowboy",
        tool: "cowboy_execute",
        inputSchema: { type: "object" },
      },
      {
        name: "cowboy_receipt",
        server: "cowboy",
        tool: "cowboy_receipt",
        inputSchema: { type: "object" },
      },
      {
        name: "memory_search",
        server: "matrix",
        tool: "memory_search",
        inputSchema: { type: "object" },
      },
      { name: "docs_query", server: "docs", tool: "query", inputSchema: { type: "object" } },
      ...extraTools,
    ],
    capabilities: {
      cowboySwarm,
      experimental: {
        cowboySwarm: { enabled: cowboySwarm },
      },
    },
  });
  facade.beginTurn("sess-1");
  return { facade, calls };
}

test("readDescriptor validates swarm_policy strictly and rejects coexistence with subagent_policy", async () => {
  const cases = [
    {
      name: "valid depth-1 read-only worker",
      policy: {
        swarm_id: "swm-1",
        coordinator_session_id: "coord-1",
        member_id: "mem-1",
        member_name: "reviewer",
        depth: 1,
        read_only: true,
        allow_mcp: false,
      },
      ok: true,
    },
    {
      name: "valid depth-2 writable helper",
      policy: {
        swarm_id: "swm-1",
        coordinator_session_id: "coord-1",
        member_id: "mem-2",
        member_name: "helper-1",
        depth: 2,
        read_only: false,
        allow_mcp: true,
      },
      ok: true,
    },
    {
      name: "depth 0 rejected",
      policy: {
        swarm_id: "swm-1",
        coordinator_session_id: "coord-1",
        member_id: "mem-1",
        member_name: "reviewer",
        depth: 0,
        read_only: true,
        allow_mcp: false,
      },
      ok: false,
    },
    {
      name: "depth 3 rejected",
      policy: {
        swarm_id: "swm-1",
        coordinator_session_id: "coord-1",
        member_id: "mem-1",
        member_name: "reviewer",
        depth: 3,
        read_only: true,
        allow_mcp: false,
      },
      ok: false,
    },
    {
      name: "empty member_name rejected",
      policy: {
        swarm_id: "swm-1",
        coordinator_session_id: "coord-1",
        member_id: "mem-1",
        member_name: "   ",
        depth: 1,
        read_only: true,
        allow_mcp: false,
      },
      ok: false,
    },
    {
      name: "non-boolean read_only rejected",
      policy: {
        swarm_id: "swm-1",
        coordinator_session_id: "coord-1",
        member_id: "mem-1",
        member_name: "reviewer",
        depth: 1,
        read_only: "true",
        allow_mcp: false,
      },
      ok: false,
    },
  ];

  for (const tc of cases) {
    const { dir, file } = makeDescriptorFile({ swarm_policy: tc.policy });
    try {
      if (tc.ok) {
        const parsed = await readDescriptor(undefined, file);
        assert.deepEqual(parsed.swarm_policy, tc.policy, tc.name);
      } else {
        await assert.rejects(() => readDescriptor(undefined, file), /swarm_policy/, tc.name);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const both = makeDescriptorFile({
    subagent_policy: { parent_session_id: "parent-1", read_only: true, allow_mcp: false },
    swarm_policy: {
      swarm_id: "swm-1",
      member_id: "mem-1",
      member_name: "reviewer",
      depth: 1,
      read_only: true,
      allow_mcp: false,
    },
  });
  try {
    await assert.rejects(
      () => readDescriptor(undefined, both.file),
      /both subagent_policy and swarm_policy/,
    );
  } finally {
    rmSync(both.dir, { recursive: true, force: true });
  }
});

test("Facade.tools() scopes Swarm and SwarmBoard by capability, depth, and read_only while staying within agy 52 KiB budget", () => {
  // Root without cowboySwarm capability: hides Swarm and SwarmBoard.
  const rootOff = makeFacade({ cowboySwarm: false });
  const offNames = new Set(rootOff.facade.tools().map((t) => t.name));
  assert.equal(offNames.has("Swarm"), false);
  assert.equal(offNames.has("SwarmBoard"), false);
  assert.equal(offNames.has("Subagent"), true);

  // Root with cowboySwarm capability + 120 bloated user MCP tools: Swarm & SwarmBoard survive Priority-1 budget.
  const bloatedUserTools = Array.from({ length: 120 }, (_, i) => ({
    name: `user_tool_${i}`,
    server: "user_r2",
    tool: `op_${i}`,
    description: "x".repeat(400),
    inputSchema: { type: "object", properties: { payload: { type: "string" } } },
  }));
  const rootOn = makeFacade({ cowboySwarm: true, extraTools: bloatedUserTools });
  const rootTools = rootOn.facade.tools();
  const rootNames = new Set(rootTools.map((t) => t.name));
  assert.equal(rootNames.has("Swarm"), true);
  assert.equal(rootNames.has("SwarmBoard"), true);
  assert.equal(rootNames.has("ReadFile"), true);
  const serializedBytes = Buffer.byteLength(JSON.stringify(rootTools), "utf8");
  assert.ok(serializedBytes <= 52_000, `Expected <= 52000 bytes, got ${serializedBytes}`);

  // Depth-1 read-only Swarm worker: gets read tools + Swarm + SwarmBoard, no write/exec/Subagent tools.
  const d1Ro = makeFacade({
    cowboySwarm: true,
    swarmPolicy: {
      swarm_id: "swm-1",
      member_id: "mem-1",
      member_name: "reviewer",
      depth: 1,
      read_only: true,
      allow_mcp: false,
    },
  });
  const d1Names = new Set(d1Ro.facade.tools().map((t) => t.name));
  assert.equal(d1Names.has("ReadFile"), true);
  assert.equal(d1Names.has("Swarm"), true);
  assert.equal(d1Names.has("SwarmBoard"), true);
  assert.equal(d1Names.has("WriteFile"), false);
  assert.equal(d1Names.has("EditFile"), false);
  assert.equal(d1Names.has("RunCommand"), false);
  assert.equal(d1Names.has("Subagent"), false);
  assert.equal(d1Names.has("docs_query"), false);

  // Depth-2 writable Swarm helper: gets write tools + SwarmBoard, NO Swarm and NO Subagent.
  const d2Rw = makeFacade({
    cowboySwarm: true,
    swarmPolicy: {
      swarm_id: "swm-1",
      member_id: "mem-2",
      member_name: "helper-1",
      depth: 2,
      read_only: false,
      allow_mcp: false,
    },
  });
  const d2Names = new Set(d2Rw.facade.tools().map((t) => t.name));
  assert.equal(d2Names.has("WriteFile"), true);
  assert.equal(d2Names.has("RunCommand"), true);
  assert.equal(d2Names.has("SwarmBoard"), true);
  assert.equal(d2Names.has("Swarm"), false);
  assert.equal(d2Names.has("Subagent"), false);
});

test("Facade.call() enforces read-only, depth-2, allow_mcp, and deterministic Swarm/SwarmBoard routing", async () => {
  const seen = [];
  const { facade: root } = makeFacade({
    cowboySwarm: true,
    onCall: async (method, params) => {
      seen.push({ method, params });
      return {
        content: [{ type: "text", text: JSON.stringify({ state: "ok", value: { ok: true } }) }],
      };
    },
  });

  // Swarm status -> cowboy_read
  await root.call("sess-1", "Swarm", { action: "status" }, undefined, { callId: "c1" });
  assert.equal(seen.at(-1).method, "cowboy/extensionCall");
  assert.equal(seen.at(-1).params.name, "cowboy_read");
  assert.match(seen.at(-1).params.arguments.code, /cowboy\.swarm\.status/);

  // Swarm add -> cowboy_execute with deterministic operation ID on same callId + turnNonce
  await root.call(
    "sess-1",
    "Swarm",
    { action: "add", name: "worker-1", brief: "Implement tests", workspace: "share" },
    undefined,
    { callId: "c2" },
  );
  const op1 = seen.at(-1).params.arguments.operation;
  assert.equal(seen.at(-1).params.name, "cowboy_execute");
  assert.equal(seen.at(-1).params.arguments.action, "swarm.add");
  assert.match(op1, /^swm-add-[0-9a-f]{24}$/);

  await root.call(
    "sess-1",
    "Swarm",
    { action: "add", name: "worker-1", brief: "Implement tests", workspace: "share" },
    undefined,
    { callId: "c2" },
  );
  assert.equal(seen.at(-1).params.arguments.operation, op1);

  await root.call(
    "sess-1",
    "Swarm",
    { action: "add", name: "worker-1", brief: "Implement tests", workspace: "share" },
    undefined,
    { callId: "c3" },
  );
  assert.notEqual(seen.at(-1).params.arguments.operation, op1);

  // SwarmBoard post & read
  await root.call(
    "sess-1",
    "SwarmBoard",
    { action: "post", channel: "general", body: "@worker-1 please start" },
    undefined,
    { callId: "c4" },
  );
  assert.equal(seen.at(-1).params.arguments.action, "swarm.post");
  assert.match(seen.at(-1).params.arguments.operation, /^swm-post-[0-9a-f]{24}$/);

  await root.call("sess-1", "SwarmBoard", { action: "read", limit: 20 }, undefined, {
    callId: "c5",
  });
  assert.equal(seen.at(-1).params.arguments.action, "swarm.read");

  // Depth-1 read-only worker refuses WriteFile, RunCommand, Subagent, and non-Cowboy MCP.
  const { facade: d1Ro } = makeFacade({
    cowboySwarm: true,
    swarmPolicy: {
      swarm_id: "swm-1",
      coordinator_session_id: "coord-1",
      member_id: "mem-1",
      member_name: "reviewer",
      depth: 1,
      read_only: true,
      allow_mcp: false,
    },
  });
  const expectErr = (res, pattern) => {
    assert.equal(res.isError, true);
    assert.match(res.content?.[0]?.text ?? "", pattern);
  };
  expectErr(await d1Ro.call("sess-1", "WriteFile", { path: "a.txt", content: "x" }), /read-only/i);
  expectErr(await d1Ro.call("sess-1", "RunCommand", { command: "echo hi" }), /read-only/i);
  expectErr(
    await d1Ro.call("sess-1", "Subagent", { prompt: "hi" }),
    /Swarm workers cannot use subagent/i,
  );
  expectErr(await d1Ro.call("sess-1", "docs_query", { q: "x" }), /MCP|disabled/i);

  // Depth-2 Swarm helper refuses Swarm tool.
  const { facade: d2 } = makeFacade({
    cowboySwarm: true,
    swarmPolicy: {
      swarm_id: "swm-1",
      coordinator_session_id: "coord-1",
      member_id: "mem-2",
      member_name: "helper-1",
      depth: 2,
      read_only: false,
      allow_mcp: false,
    },
  });
  expectErr(
    await d2.call("sess-1", "Swarm", { action: "add", name: "x", brief: "y" }),
    /Depth-2 Swarm helpers cannot call Swarm/i,
  );
});

test("Extensions.syncCapabilities updates cowboySwarm and presentation/plan-gate recognize Swarm tools", async () => {
  const { facade } = makeFacade({
    cowboySwarm: false,
    onCall: async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            swarm: { enabled: true },
            subagents: { enabled: true, worktrees: true },
          }),
        },
      ],
    }),
  });
  assert.equal(facade.extensions.supportsSwarm(), false);
  const changed = await facade.extensions.syncCapabilities(facade.connection);
  assert.equal(changed, true);
  assert.equal(facade.extensions.supportsSwarm(), true);

  const shownSwarm = presentToolCall({
    name: "mcp_cowboy_Swarm",
    rawInput: { action: "add", name: "worker-1", toolSummary: "Spawn worker" },
  });
  assert.equal(shownSwarm.name, "Swarm");
  assert.equal(shownSwarm.kind, "think");
  assert.equal(shownSwarm.title, "Swarm add: worker-1");

  const shownBoard = presentToolCall({
    name: "mcp_cowboy_SwarmBoard",
    rawInput: { action: "post", channel: "backend", toolSummary: "Post update" },
  });
  assert.equal(shownBoard.name, "SwarmBoard");
  assert.equal(shownBoard.kind, "think");
  assert.equal(shownBoard.title, "SwarmBoard post #backend");

  assert.equal(planToolPolicy("Swarm", { action: "status" }), "allow");
  assert.equal(planToolPolicy("Swarm", { action: "stop" }), "refuse");
  assert.equal(planToolPolicy("Swarm"), "refuse");
  assert.equal(planToolPolicy("SwarmBoard", { action: "read", peek: true }), "allow");
  assert.equal(planToolPolicy("SwarmBoard", { action: "read" }), "refuse");
});

test("SwarmBoard emits deterministic operation IDs for read/claim/complete_task and respects aborted turns", async () => {
  const seen = [];
  const { facade } = makeFacade({
    cowboySwarm: true,
    onCall: async (method, params) => {
      seen.push({ method, params });
      return {
        content: [{ type: "text", text: JSON.stringify({ state: "ok", value: { ok: true } }) }],
      };
    },
  });

  for (const [action, extra, prefix] of [
    ["read", { channel: "main" }, /^swm-read-/],
    ["claim", { channel: "main" }, /^swm-claim-/],
    ["complete_task", { task_id: "t-1", summary: "done" }, /^swm-complete-/],
  ]) {
    await facade.call("sess-1", "SwarmBoard", { action, ...extra }, undefined, {
      callId: `c-${action}`,
    });
    const firstOp = seen.at(-1).params.arguments.operation;
    assert.match(firstOp, prefix, `${action} must supply deterministic operation ID`);
    await facade.call("sess-1", "SwarmBoard", { action, ...extra }, undefined, {
      callId: `c-${action}`,
    });
    assert.equal(seen.at(-1).params.arguments.operation, firstOp);
  }

  // Aborted turn must be rejected before calling cowboy/extensionCall.
  const countBefore = seen.length;
  const ac = new AbortController();
  ac.abort();
  const res = await facade.call(
    "sess-1",
    "Swarm",
    { action: "add", name: "ghost", brief: "should not fire", read_only: true },
    undefined,
    { signal: ac.signal, callId: "c-aborted" },
  );
  assert.equal(res.isError, true);
  assert.equal(seen.length, countBefore, "aborted turn must not send cowboy_execute");
});
