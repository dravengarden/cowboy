import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Extensions } from "./extensions.mjs";
import { Facade } from "./facade.mjs";
import { readDescriptor } from "./launch.mjs";
import { planToolPolicy } from "./plan-gate.mjs";
import { presentToolCall } from "./presentation.mjs";
import { routingText } from "./projection.mjs";
import { parseWorkflowTurnHeader } from "./workflow-durable.mjs";

function baseDescriptor(extra = {}) {
  return {
    schema: 1,
    endpoint: "ws://127.0.0.1:43210",
    bearer_token: "b".repeat(64),
    binding: {
      schema: 1,
      environment: { id: "env-stage4" },
      workspace: { cwd: "/srv/workspace" },
    },
    ...extra,
  };
}

function makeFacade({
  workflowAgentPolicy = undefined,
  cowboyWorkflows = false,
  extraTools = [],
  onExtensionCall = undefined,
  onProcessCall = undefined,
} = {}) {
  const seen = [];
  const connection = {
    info: { platformOs: "linux", cwd: "/srv/workspace" },
    async call(method, params) {
      seen.push({ method, params });
      if (method === "process/start" || method === "process/read") {
        if (onProcessCall) return await onProcessCall(method, params);
      }
      if (method === "cowboy/extensionCall") {
        if (onExtensionCall) return await onExtensionCall(params);
        return {
          content: [{ type: "text", text: JSON.stringify({ state: "ok", value: { ok: true } }) }],
          isError: false,
        };
      }
      return {};
    },
  };
  const facade = new Facade(connection, {
    root: "/srv/workspace",
    shell: "/bin/sh",
    workflowAgentPolicy,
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
      ...extraTools,
    ],
    capabilities: {
      cowboyWorkflows,
      confirmed: true,
      experimental: {
        cowboyWorkflows: { enabled: cowboyWorkflows },
      },
    },
  });
  return { facade, seen };
}

test("readDescriptor accepts valid workflow_agent_policy and rejects combined or malformed policies", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cowboy-stage4-desc-"));
  try {
    const validPath = join(dir, "valid.json");
    await writeFile(
      validPath,
      JSON.stringify(
        baseDescriptor({
          workflow_agent_policy: {
            workflow_id: "wf-abc123",
            agent_id: "wfag-def456",
            parent_session_id: "sess-root",
            read_only: true,
            allow_mcp: false,
          },
        }),
      ),
    );
    await chmod(validPath, 0o600);
    const parsed = await readDescriptor(undefined, validPath);
    assert.equal(parsed.workflow_agent_policy.workflow_id, "wf-abc123");
    assert.equal(parsed.workflow_agent_policy.read_only, true);

    const combinedSubPath = join(dir, "combined-sub.json");
    await writeFile(
      combinedSubPath,
      JSON.stringify(
        baseDescriptor({
          subagent_policy: { parent_session_id: "sess-root", read_only: true, allow_mcp: false },
          workflow_agent_policy: {
            workflow_id: "wf-1",
            agent_id: "wfag-1",
            parent_session_id: "sess-root",
            read_only: true,
            allow_mcp: false,
          },
        }),
      ),
    );
    await chmod(combinedSubPath, 0o600);
    await assert.rejects(
      () => readDescriptor(undefined, combinedSubPath),
      /cannot combine workflow_agent_policy/,
    );

    const combinedSwarmPath = join(dir, "combined-swarm.json");
    await writeFile(
      combinedSwarmPath,
      JSON.stringify(
        baseDescriptor({
          swarm_policy: {
            swarm_id: "sw-1",
            coordinator_session_id: "sess-root",
            member_id: "m-1",
            member_name: "alpha",
            depth: 1,
            read_only: true,
            allow_mcp: false,
          },
          workflow_agent_policy: {
            workflow_id: "wf-1",
            agent_id: "wfag-1",
            parent_session_id: "sess-root",
            read_only: true,
            allow_mcp: false,
          },
        }),
      ),
    );
    await chmod(combinedSwarmPath, 0o600);
    await assert.rejects(
      () => readDescriptor(undefined, combinedSwarmPath),
      /cannot combine workflow_agent_policy/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Facade.tools() gates RunWorkflow/StopWorkflow on root and Finish on workflow children within 52 KiB budget", () => {
  const rootOff = makeFacade({ cowboyWorkflows: false }).facade;
  const offNames = new Set(rootOff.tools().map((t) => t.name));
  assert.equal(offNames.has("RunWorkflow"), false);
  assert.equal(offNames.has("StopWorkflow"), false);
  assert.equal(offNames.has("Finish"), false);

  const bloatedUserTools = Array.from({ length: 120 }, (_, i) => ({
    name: `user_tool_${i}`,
    server: "user_mcp",
    tool: `tool_${i}`,
    description: "x".repeat(600),
    inputSchema: { type: "object", properties: { payload: { type: "string" } } },
  }));
  const rootOn = makeFacade({ cowboyWorkflows: true, extraTools: bloatedUserTools }).facade;
  const rootTools = rootOn.tools();
  const rootNames = new Set(rootTools.map((t) => t.name));
  assert.equal(rootNames.has("RunWorkflow"), true);
  assert.equal(rootNames.has("StopWorkflow"), true);
  assert.equal(rootNames.has("Finish"), false);
  const totalBytes = Buffer.byteLength(JSON.stringify(rootTools), "utf8");
  assert.ok(totalBytes <= 52_000, `tool list exceeded 52 KiB budget: ${totalBytes}`);

  const roChild = makeFacade({
    cowboyWorkflows: true,
    workflowAgentPolicy: {
      workflow_id: "wf-1",
      agent_id: "wfag-1",
      parent_session_id: "sess-root",
      read_only: true,
      allow_mcp: false,
    },
  }).facade;
  const roNames = new Set(roChild.tools().map((t) => t.name));
  assert.equal(roNames.has("ReadFile"), true);
  assert.equal(roNames.has("Finish"), true);
  assert.equal(roNames.has("WriteFile"), false);
  assert.equal(roNames.has("RunCommand"), false);
  assert.equal(roNames.has("RunWorkflow"), false);
  assert.equal(roNames.has("Subagent"), false);

  const rwChild = makeFacade({
    cowboyWorkflows: true,
    workflowAgentPolicy: {
      workflow_id: "wf-1",
      agent_id: "wfag-2",
      parent_session_id: "sess-root",
      read_only: false,
      allow_mcp: false,
    },
  }).facade;
  const rwNames = new Set(rwChild.tools().map((t) => t.name));
  assert.equal(rwNames.has("WriteFile"), true);
  assert.equal(rwNames.has("RunCommand"), true);
  assert.equal(rwNames.has("Finish"), true);
  assert.equal(rwNames.has("RunWorkflow"), false);
});

test("routingText drops run-workflow from unavailable skills note only when workflowsEnabled is true", () => {
  const disabled = routingText({ workflowsEnabled: false });
  assert.match(disabled, /run-workflow/);
  assert.doesNotMatch(disabled, /mcp_cowboy_RunWorkflow/);

  const enabled = routingText({ workflowsEnabled: true });
  assert.doesNotMatch(enabled, /slash commands[^.]*run-workflow/);
  assert.match(enabled, /mcp_cowboy_RunWorkflow/);
});

test("Facade.call() enforces read_only_inherit, pre-Finish dirty worktree check, and deterministic routing", async () => {
  const { facade: root, seen: rootSeen } = makeFacade({ cowboyWorkflows: true });
  root.beginTurn("sess-root", { turnNonce: "nonce-1" });
  const startRes = await root.call(
    "sess-root",
    "RunWorkflow",
    { Script: "1 + 1", Description: "sum", WaitMsBeforeAsync: 1000 },
    undefined,
    { callId: "c1" },
  );
  assert.notEqual(startRes.isError, true);
  const startCall = rootSeen.find((e) => e.method === "cowboy/extensionCall");
  assert.equal(startCall.params.arguments.action, "workflows.start");
  assert.equal(startCall.params.arguments.arguments.script, "1 + 1");
  assert.equal(startCall.params.arguments.arguments.wait_ms_before_async, 1000);

  const stopRes = await root.call(
    "sess-root",
    "StopWorkflow",
    { workflow_id: "wf-123", reason: "done" },
    undefined,
    { callId: "c2" },
  );
  assert.notEqual(stopRes.isError, true);
  assert.equal(rootSeen.at(-1).params.arguments.action, "workflows.stop");

  // Read-only workflow child refuses WriteFile with read_only_inherit hint
  const { facade: roChild } = makeFacade({
    workflowAgentPolicy: {
      workflow_id: "wf-1",
      agent_id: "wfag-1",
      parent_session_id: "sess-root",
      read_only: true,
      allow_mcp: false,
    },
  });
  const parsedTurn = parseWorkflowTurnHeader(
    '<cowboy_workflow_turn workflow_id="wf-1" agent_id="wfag-1" turn_seq="2" token="tok1234567890">\nhello\n</cowboy_workflow_turn>',
  );
  assert.deepEqual(parsedTurn, { turnSeq: 2, turnToken: "tok1234567890" });
  roChild.beginTurn("sess-child-ro", { turnNonce: "n-ro", workflowTurn: parsedTurn });
  const writeDenied = await roChild.call(
    "sess-child-ro",
    "WriteFile",
    { path: "a.txt", content: "hi" },
    undefined,
    { callId: "w1" },
  );
  assert.equal(writeDenied.isError, true);
  assert.match(writeDenied.content[0].text, /read_only_inherit/);

  // Writable workflow child refuses Finish when git worktree is dirty or verification
  // fails (non-zero exit / non-40-hex SHA), and succeeds with verified 40-hex HEAD
  // using the real chunked `process/read` cursor protocol.
  let gitOut = "DIRTY\n M foo.txt\n";
  let gitExitCode = 3;
  const { facade: rwChild, seen: rwSeen } = makeFacade({
    workflowAgentPolicy: {
      workflow_id: "wf-1",
      agent_id: "wfag-2",
      parent_session_id: "sess-root",
      read_only: false,
      allow_mcp: false,
    },
    onProcessCall: async (method, params) => {
      if (method === "process/start") {
        assert.match(params.processId, /^cowboy-agy-/);
        assert.match(params.cwd, /^file:\/\//);
        assert.deepEqual(params.env, {});
        assert.equal(params.pipeStdin, false);
        assert.equal(params.arg0, null);
        return { processId: params.processId };
      }
      if (params.afterSeq === null) {
        return {
          chunks: [
            {
              seq: 1,
              stream: "stdout",
              chunk: Buffer.from(gitOut, "utf8").toString("base64"),
            },
          ],
          exited: true,
          exitCode: gitExitCode,
          closed: true,
        };
      }
      return { chunks: [], exited: true, exitCode: gitExitCode, closed: true };
    },
  });
  rwChild.beginTurn("sess-child-rw", { turnNonce: "n-rw", workflowTurn: parsedTurn });

  const dirtyRes = await rwChild.call(
    "sess-child-rw",
    "Finish",
    { result: { ok: true }, head_commit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    undefined,
    { callId: "f1" },
  );
  assert.equal(dirtyRes.isError, true);
  assert.match(dirtyRes.content[0].text, /uncommitted_changes/);
  assert.equal(
    rwSeen.some((e) => e.method === "cowboy/extensionCall"),
    false,
    "dirty Finish must never invoke workflows.agent_finish",
  );

  // Non-zero git verification exit must fail closed even if caller passed head_commit.
  gitOut = "NOT_GIT\n";
  gitExitCode = 2;
  const nonGitRes = await rwChild.call(
    "sess-child-rw",
    "Finish",
    { result: { ok: true }, head_commit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    undefined,
    { callId: "f1b" },
  );
  assert.equal(nonGitRes.isError, true);
  assert.match(nonGitRes.content[0].text, /git_verification_failed/);
  assert.equal(
    rwSeen.some((e) => e.method === "cowboy/extensionCall"),
    false,
    "failed git verification must never trust caller-supplied head_commit",
  );

  gitOut = "CLEAN\t0123456789abcdef0123456789abcdef01234567\n";
  gitExitCode = 0;
  const cleanRes = await rwChild.call(
    "sess-child-rw",
    "Finish",
    { result: { ok: true }, head_commit: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
    undefined,
    { callId: "f2" },
  );
  assert.notEqual(cleanRes.isError, true);
  const finishCall = rwSeen.find((e) => e.method === "cowboy/extensionCall");
  assert.equal(finishCall.params.arguments.action, "workflows.agent_finish");
  assert.equal(finishCall.params.arguments.arguments.turn_seq, 2);
  assert.equal(finishCall.params.arguments.arguments.turn_token, "tok1234567890");
  assert.equal(
    finishCall.params.arguments.arguments.head_commit,
    "0123456789abcdef0123456789abcdef01234567",
  );
});

test("Extensions.syncCapabilities refreshes workflows across rollout enablement and downgrade", async () => {
  // Older capabilities already confirmed while workflows is still false (mixed-version rollout).
  const ext = new Extensions({
    tools: [
      { name: "cowboy_status", server: "cowboy", tool: "cowboy_status", inputSchema: {} },
      { name: "cowboy_read", server: "cowboy", tool: "cowboy_read", inputSchema: {} },
      { name: "cowboy_execute", server: "cowboy", tool: "cowboy_execute", inputSchema: {} },
    ],
    capabilities: { backgroundCommands: true, cowboyWorkflows: false, confirmed: true },
  });
  assert.equal(ext.needsWorkflowCapabilityRefresh(1_000), true);
  let workflowsFlag = true;
  const conn = {
    async call() {
      return {
        isError: false,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              commands: { enabled: true },
              workflows: { enabled: workflowsFlag },
            }),
          },
        ],
      };
    },
  };
  const enabledChanged = await ext.syncCapabilities(conn, { nowMs: 1_000 });
  assert.equal(enabledChanged, true);
  assert.equal(ext.supportsWorkflows(), true);
  // Within cooldown window, refresh is not re-triggered.
  assert.equal(ext.needsWorkflowCapabilityRefresh(10_000), false);
  // After cooldown window, downgrade flips cowboyWorkflows back to false and signals change.
  workflowsFlag = false;
  assert.equal(ext.needsWorkflowCapabilityRefresh(40_000), true);
  const downgradedChanged = await ext.syncCapabilities(conn, { nowMs: 40_000 });
  assert.equal(downgradedChanged, true);
  assert.equal(ext.supportsWorkflows(), false);

  const shownRun = presentToolCall({
    name: "mcp_cowboy_RunWorkflow",
    rawInput: { Description: "Fan out audit" },
  });
  assert.equal(shownRun.name, "RunWorkflow");
  assert.equal(shownRun.title, "RunWorkflow: Fan out audit");

  const shownStop = presentToolCall({
    name: "mcp_cowboy_StopWorkflow",
    rawInput: { workflow_id: "wf-99" },
  });
  assert.equal(shownStop.name, "StopWorkflow");
  assert.equal(shownStop.title, "Stop workflow wf-99");

  assert.equal(planToolPolicy("RunWorkflow"), "refuse");
  assert.equal(planToolPolicy("StopWorkflow"), "allow");
  assert.equal(planToolPolicy("Finish"), "allow");
});
