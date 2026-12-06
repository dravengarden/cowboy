import assert from "node:assert/strict";
import test from "node:test";

import { parseCommandReply } from "./background-command-invocations.mjs";
import { Extensions } from "./extensions.mjs";
import { ToolError, UncertainEffect } from "./facade-tools.mjs";
import { Facade } from "./facade.mjs";
import { planToolPolicy } from "./plan-gate.mjs";
import { isOrchestratorModel, modelQuotaGroup, Subagents } from "./subagents.mjs";

function makeFacade({ backgroundCommands = true, managed = false, onCall } = {}) {
  const calls = [];
  const uncertain = [];
  const connection = {
    async call(method, params) {
      calls.push({ method, params });
      if (method === "cowboy/extensionCall" && onCall) {
        return await onCall(params);
      }
      if (method === "cowboy/uncertain") {
        return { ok: true };
      }
      return { content: [{ type: "text", text: "{}" }] };
    },
  };
  const facade = new Facade(connection, {
    root: "/workspace/repo",
    shell: "/bin/bash",
    managed,
    onUncertain: (sessionId, method) => uncertain.push({ sessionId, method }),
  });
  if (!managed) {
    facade.extensions = new Extensions({
      tools: [
        { name: "cowboy_status", server: "cowboy", tool: "cowboy_status" },
        { name: "cowboy_execute", server: "cowboy", tool: "cowboy_execute" },
        { name: "cowboy_receipt", server: "cowboy", tool: "cowboy_receipt" },
      ],
      capabilities: { backgroundCommands },
    });
  }
  const session = facade.session("sess-1");
  session.turn = { id: "turn-1", closed: false, cancelled: false, inflight: new Set() };
  return { facade, session, calls, uncertain };
}

test("RunCommand advertises background only when Controller and Machine 57 support it", () => {
  const withoutCap = makeFacade({ backgroundCommands: false });
  const runWithout = withoutCap.facade.tools().find((t) => t.name === "RunCommand");
  assert.equal(runWithout.inputSchema.properties.background, undefined);
  assert.equal(runWithout.inputSchema.properties.timeout_seconds.maximum, 600);

  const withCap = makeFacade({ backgroundCommands: true });
  const runWith = withCap.facade.tools().find((t) => t.name === "RunCommand");
  assert.equal(runWith.inputSchema.properties.background?.type, "boolean");
  assert.equal(runWith.inputSchema.properties.timeout_seconds.maximum, 14_400);

  const managed = makeFacade({ backgroundCommands: true, managed: true });
  const runManaged = managed.facade.tools().find((t) => t.name === "RunCommand");
  assert.equal(runManaged.inputSchema.properties.background, undefined);
});

test("RunCommand background validates arguments and routes start/read/stop preserving shellCwd", async () => {
  const { facade, session, calls } = makeFacade({
    backgroundCommands: true,
    onCall: async ({ arguments: execArgs }) => {
      if (execArgs.action === "commands.start") {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                command_id: "bg-abc123",
                status: "running",
                deadline_ms: 999_000,
                notice_armed: true,
              }),
            },
          ],
        };
      }
      if (execArgs.action === "commands.read") {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                command_id: "bg-abc123",
                status: "completed",
                exit_code: 0,
                output: "all tests passed\n",
                truncated: false,
                output_evicted: false,
              }),
            },
          ],
        };
      }
      if (execArgs.action === "commands.stop") {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                command_id: "bg-abc123",
                status: "stopped",
                cleanup_state: "confirmed",
              }),
            },
          ],
        };
      }
      throw new Error(`unexpected action ${execArgs.action}`);
    },
  });

  // Invalid background type and combinations fail before dispatching.
  const badType = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command: "echo hi", background: "yes" },
  });
  assert.equal(badType.isError, true);
  assert.match(badType.content[0].text, /boolean/);

  const badComboId = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command_id: "bg-1", background: true },
  });
  assert.equal(badComboId.isError, true);
  assert.match(badComboId.content[0].text, /command_id/);

  const badComboWait = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command: "echo hi", background: true, wait_seconds: 10 },
  });
  assert.equal(badComboWait.isError, true);
  assert.match(badComboWait.content[0].text, /wait_seconds/);
  assert.equal(calls.length, 0);

  // Set persistent shellCwd and verify commands.start passes it without mutating it.
  session.shellCwd = "/workspace/repo/crates/foo";
  const started = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command: "cd /tmp && cargo test", background: true, timeout_seconds: 1800 },
  });
  assert.notEqual(started.isError, true);
  assert.match(started.content[0].text, /bg-abc123/);
  assert.equal(session.shellCwd, "/workspace/repo/crates/foo");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.name, "cowboy_execute");
  assert.equal(calls[0].params.arguments.action, "commands.start");
  assert.deepEqual(calls[0].params.arguments.arguments, {
    command: "cd /tmp && cargo test",
    cwd: "/workspace/repo/crates/foo",
    timeout_seconds: 1800,
  });
  assert.match(calls[0].params.arguments.operation, /^bg-start-/);

  // RunCommand with bg-* command_id routes to commands.read and clamps wait_seconds <= 30.
  const read = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command_id: "bg-abc123", wait_seconds: 60 },
  });
  assert.notEqual(read.isError, true);
  assert.match(read.content[0].text, /all tests passed/);
  assert.equal(calls[1].params.arguments.action, "commands.read");
  assert.deepEqual(calls[1].params.arguments.arguments, {
    command_id: "bg-abc123",
    wait_seconds: 30,
  });

  // StopCommand with bg-* routes to commands.stop.
  const stopped = await facade.answerOnce({
    sessionId: "sess-1",
    name: "StopCommand",
    args: { command_id: "bg-abc123" },
  });
  assert.notEqual(stopped.isError, true);
  assert.match(stopped.content[0].text, /Stopped background command bg-abc123/);
  assert.equal(calls[2].params.arguments.action, "commands.stop");
  assert.deepEqual(calls[2].params.arguments.arguments, { command_id: "bg-abc123" });
});

test("child subagents are blocked from background RunCommand, StopCommand, and direct cowboy_execute commands.*", async () => {
  const { facade, calls } = makeFacade({ backgroundCommands: true });
  facade.link("child-1", "sess-1");
  const child = facade.session("child-1");
  child.turn = { id: "turn-child", closed: false, cancelled: false, inflight: new Set() };

  for (const [name, args] of [
    ["RunCommand", { command: "echo hi", background: true }],
    ["RunCommand", { command_id: "bg-1" }],
    ["StopCommand", { command_id: "bg-1" }],
    [
      "cowboy_execute",
      { action: "commands.start", operation: "op-1", arguments: { command: "echo hi" } },
    ],
  ]) {
    const res = await facade.answerOnce({ sessionId: "child-1", name, args });
    assert.equal(res.isError, true, `${name} should be refused for subagent`);
    assert.match(res.content[0].text, /subagent|managed/);
  }
  assert.equal(calls.length, 0);
});

test("outcome_unknown on commands.read is a tool error and does not fence the turn", async () => {
  const reply = {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          state: "error",
          error: { code: "outcome_unknown", message: "read confirmation timed out" },
        }),
      },
    ],
  };
  assert.throws(() => parseCommandReply(reply, "commands.read"), ToolError);
  for (const action of ["commands.start", "commands.stop"]) {
    assert.throws(() => parseCommandReply(reply, action), UncertainEffect);
  }
  const { facade, session, calls, uncertain } = makeFacade({ onCall: async () => reply });
  const res = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command_id: "bg-1", wait_seconds: 30 },
  });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /read confirmation timed out/);
  assert.equal(uncertain.length, 0);
  assert.equal(session.turn.cancelled, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "cowboy/extensionCall");
});

test("outcome_unknown on commands.start propagates UncertainEffect without blind retry", async () => {
  const { facade, calls, uncertain } = makeFacade({
    backgroundCommands: true,
    onCall: async () => ({
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            state: "error",
            error: { code: "outcome_unknown", message: "start confirmation timed out" },
          }),
        },
      ],
    }),
  });

  const res = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command: "sleep 10", background: true },
  });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /outcome unknown/);
  assert.equal(uncertain.length, 1);
  assert.equal(uncertain[0].method, "commands.start");
  // Exactly one extension call + one uncertain report: never retried.
  assert.equal(calls.filter((c) => c.method === "cowboy/extensionCall").length, 1);
});

test("Plan mode enforces exact-payload approval on RunCommand(background:true) and auto-allows StopCommand", async () => {
  assert.equal(planToolPolicy("RunCommand"), "approve");
  assert.equal(planToolPolicy("StopCommand"), "allow");

  const seenAuth = [];
  const { facade, calls } = makeFacade({ backgroundCommands: true });
  facade.setAuthorizer(async (call, meta) => {
    seenAuth.push({ name: call.name, args: meta.args });
    return { allowed: false, reason: "owner denied background command in plan mode" };
  });

  const denied = await facade.answerOnce({
    sessionId: "sess-1",
    name: "RunCommand",
    args: { command: "cargo build", background: true, timeout_seconds: 300 },
  });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /denied/);
  assert.deepEqual(seenAuth, [
    {
      name: "RunCommand",
      args: { command: "cargo build", background: true, timeout_seconds: 300 },
    },
  ]);
  assert.equal(calls.length, 0);
});

test("M2 Orchestrator models map to undefined quota group and fail closed on child subagent replay", async () => {
  for (const id of [
    "gemini-pro-orchestrator-neon",
    "gemini-pro-orchestrator",
    "gemini-pro-orchestrator-argon",
  ]) {
    assert.equal(isOrchestratorModel(id), true);
    assert.equal(modelQuotaGroup(id), undefined);
  }
  assert.equal(isOrchestratorModel("gemini-4-neon"), false);
  assert.equal(modelQuotaGroup("gemini-4-neon"), "gemini");
  assert.equal(modelQuotaGroup("claude-opus-5-5"), "claude_gpt");

  // Unaccepted Subagents host refuses child subagent replay when parent is on an Orchestrator model.
  const fakeProxy = {
    managed: false,
    turns: new Map([["parent-1", { cancelled: false, closed: false, uncertain: undefined }]]),
    effectiveMode: () => "default",
    facade: { session: () => ({ turn: { cancelled: false, ended: false, uncertain: undefined } }) },
  };
  const subagents = new Subagents(fakeProxy);
  subagents.initialize({ clientCapabilities: { subagents: {} } });
  subagents.opened("parent-1", {
    cwd: "/workspace/repo",
    projection: "",
    result: {
      configOptions: [
        {
          id: "model",
          category: "model",
          currentValue: "gemini-pro-orchestrator-neon",
          options: [
            { value: "gemini-pro-orchestrator-neon", name: "Orchestrator Neon" },
            { value: "gemini-4-neon", name: "Gemini 4 Neon" },
          ],
        },
      ],
    },
  });
  await assert.rejects(
    subagents.start("parent-1", { prompt: "inspect", description: "inspect" }),
    /acceptance grant/,
  );
  await assert.rejects(
    subagents.start("parent-1", {
      prompt: "inspect",
      description: "inspect",
      model: "gemini-pro-orchestrator-neon",
    }),
    /acceptance grant/,
  );

  // When Cowboy extensions advertise `orchestratorAccepted: true`, `isOrchestratorAccepted()`
  // becomes true without needing a Runtime protocol bump, allowing child replay to pass the gate.
  assert.equal(subagents.isOrchestratorAccepted(), false);
  fakeProxy.facade.extensions = new Extensions({
    tools: [],
    capabilities: { orchestratorAccepted: true },
  });
  assert.equal(fakeProxy.facade.extensions.supportsOrchestrator(), true);
  assert.equal(subagents.isOrchestratorAccepted(), true);
});

test("a changed request ID after reconnect resolves the original command receipt", async () => {
  let operation;
  let mutatingCalls = 0;
  const { facade, session } = makeFacade({
    onCall: async ({ name, arguments: args }) => {
      if (name === "cowboy_receipt") {
        assert.deepEqual(args, { domain: "commands", operation });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                state: "ok",
                value: { status: "committed", command: { command_id: "bg-1", status: "running" } },
              }),
            },
          ],
        };
      }
      mutatingCalls++;
      operation = args.operation;
      throw new Error("result unknown after worker connection closed");
    },
  });
  const args = { command: "sleep 10", background: true };
  const invoke = (streamId, id) =>
    facade.answerOnce({
      sessionId: "sess-1",
      name: "RunCommand",
      args,
      invocation: { streamId, id },
    });
  const first = await invoke(1, 1);
  assert.equal(first.isError, true);
  facade.unregisterRelay(1);
  session.turn = { id: "turn-2", closed: false, cancelled: false, inflight: new Set() };
  const replay = await invoke(2, 17);
  assert.equal(replay.isError, undefined);
  assert.match(replay.content[0].text, /bg-1/);
  assert.equal(mutatingCalls, 1);
});

test("independent streams can use the same RPC ID and identical arguments", async () => {
  const operations = [];
  const { facade } = makeFacade({
    onCall: async ({ arguments: args }) => {
      operations.push(args.operation);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              state: "ok",
              value: { command_id: `bg-${operations.length}`, status: "running" },
            }),
          },
        ],
      };
    },
  });
  const args = { command: "sleep 10", background: true };
  const results = await Promise.all(
    [1, 2].map((streamId) =>
      facade.answerOnce({
        sessionId: "sess-1",
        name: "RunCommand",
        args,
        invocation: { streamId, id: 1 },
      }),
    ),
  );
  assert.equal(operations.length, 2);
  assert.notEqual(operations[0], operations[1]);
  assert.ok(results.every((result) => !result.isError));
});
