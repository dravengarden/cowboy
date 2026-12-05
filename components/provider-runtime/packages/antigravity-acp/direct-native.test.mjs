import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DirectNativeModeFile } from "./direct-native-mode-file.mjs";
import { childConfinement } from "./direct-native-policy.mjs";
import { decide } from "./hook.mjs";
import { AcpProxy } from "./proxy.mjs";

const hooks = fileURLToPath(new URL("./hooks.json", import.meta.url));
const hook = fileURLToPath(new URL("./hook.mjs", import.meta.url));
const env = { COWBOY_HOOK_PROFILE: "direct-native" };

function policy(t) {
  const dir = mkdtempSync(join(tmpdir(), "cowboy-native-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = new DirectNativeModeFile(dir);
  const shim = join(dir, "agy-hook");
  writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${hook}"\n`, { mode: 0o700 });
  return { file, shim, dir };
}

function call(name, args = {}) {
  return JSON.stringify({ toolCall: { name, args } });
}

test("direct-native hook validates and reads live policy without overwriting arguments", (t) => {
  const { file, shim, dir } = policy(t);
  const options = { mode: "direct-native", modeFile: file.path };
  const check = (name, args) => decide(call(name, args), options);
  file.write(true, 1);
  assert.equal(check("write_file").reason, "plan_mode_refused");

  const invalid = join(dir, "invalid.json");
  writeFileSync(invalid, "{");
  assert.throws(() => file.validate(invalid, shim, env), /hook_configuration_invalid/);
  const extraHook = JSON.parse(readFileSync(hooks, "utf8"));
  extraHook["cowboy-facade-gate"].PreToolUse[0].hooks.push({
    type: "command",
    command: "other-hook",
  });
  writeFileSync(invalid, JSON.stringify(extraHook));
  assert.throws(() => file.validate(invalid, shim, env), /hook_configuration_invalid/);
  assert.throws(() => file.validate(hooks, shim, {}), /hook_configuration_invalid/);

  file.validate(hooks, shim, env);
  file.write(true, 2);
  for (const name of ["write_file", "edit_file", "run_command"]) {
    assert.deepEqual(check(name, { content: "original" }), { decision: "force_ask" });
  }
  for (const name of [
    "read_file",
    "update_steps",
    "ask_question",
    "search_web",
    "mcp_cowboy_ReadFile",
  ]) {
    assert.deepEqual(check(name), { decision: "allow" });
  }
  for (const name of [
    "schedule",
    "invoke_subagent",
    "define_subagent",
    "manage_subagents",
    "send_message",
    "swarm",
    "post_message",
    "read_board",
    "swarm_wait",
    "claim_next",
    "run_workflow",
    "browser_subagent",
    "execute_url",
    "open_browser_url",
    "capture_browser_screenshot",
  ]) {
    assert.equal(check(name).reason, "builtin_orchestration_disabled");
  }
  assert.equal(check("manage_task", { action: "list" }).reason, "manage_task_mutation_denied");
  assert.equal(check("mcp_cowboy_ReadFile\n").reason, "unknown_tool_denied");
  assert.equal(check("future_tool").reason, "unknown_tool_denied");
  assert.equal(decide("{", options).decision, "deny");
  assert.equal(
    decide(call("read_file", { text: "é".repeat(1024 * 512) }), options).decision,
    "deny",
  );
  assert.equal(check("read_url_content", { url: "https://example.org" }).decision, "deny");
  assert.equal(
    decide(call("read_url_content", { url: "file:///test" }), {
      ...options,
      urlFetchConfined: true,
    }).decision,
    "deny",
  );
  assert.equal(
    decide(call("read_url_content", { url: "https://example.org" }), {
      ...options,
      urlFetchConfined: true,
    }).decision,
    "allow",
  );

  for (const contents of ["{}", "{", '{"schema":1,"mode":"writable","generation":-1}']) {
    writeFileSync(file.path, contents);
    assert.equal(check("run_command").reason, "plan_mode_refused");
  }
  rmSync(file.path);
  assert.equal(check("manage_task", { action: "stop" }).reason, "plan_mode_refused");
});

async function proxyFixture(t, { urlFetchConfined = false } = {}) {
  const { file, shim } = policy(t);
  file.validate(hooks, shim, env);
  const wire = [];
  const logs = [];
  const runtime = Promise.resolve({
    facade: { beginTurn() {}, async endTurn() {} },
    urlFetchConfined,
    sessionCwd: (cwd) => cwd,
    projection: async () => "",
    checkMirror() {},
    newChannel: () => "channel",
    bindChannel() {},
    mcpServer: () => ({ name: "cowboy" }),
    evidence: { mark: async () => 0 },
  });
  const proxy = new AcpProxy({
    mode: "direct-native",
    directNativeModeFile: file,
    runtime,
    log: (line) => logs.push(line),
    client: (frame) => wire.push(["client", frame]),
    agent: (frame) => wire.push(["agent", frame]),
  });
  await runtime;
  const state = () => JSON.parse(readFileSync(file.path, "utf8"));
  const sessionId = "native";
  const client = (id, method, params) => proxy.fromClient({ jsonrpc: "2.0", id, method, params });
  const result = (id, result) => proxy.fromAgent({ jsonrpc: "2.0", id, result });
  const update = (sessionUpdate, fields) =>
    proxy.fromAgent({
      method: "session/update",
      params: { sessionId, update: { sessionUpdate, ...fields } },
    });
  const pins = () => wire.filter(([, frame]) => frame.method === "_cowboy/direct_native_activity");
  const replies = (id) => wire.filter(([side, frame]) => side === "agent" && frame.id === id);

  const open = async (mode) => {
    await client("new", "session/new", { cwd: "/repo" });
    await result("new", { sessionId, modes: { currentModeId: mode } });
  };
  const prompt = () =>
    client("prompt", "session/prompt", { sessionId, prompt: [{ type: "text", text: "hello" }] });
  return {
    proxy,
    wire,
    logs,
    state,
    sessionId,
    client,
    result,
    update,
    pins,
    replies,
    open,
    prompt,
  };
}

test("direct-native proxy fences permissions by generation and pins execution outside replay", async (t) => {
  const { proxy, wire, logs, state, sessionId, client, result, update, pins, replies } =
    await proxyFixture(t);
  assert.equal(state().mode, "plan");
  await client("new", "session/new", { cwd: "/repo" });
  await update("agent_message_chunk", { content: { type: "text", text: "replay" } });
  assert.equal(pins().length, 0);
  await result("new", { sessionId, modes: { currentModeId: "default" } });
  assert.equal(state().mode, "writable");
  await update("available_commands_update", { availableCommands: [] });
  assert.equal(pins().length, 0);
  await update("agent_thought_chunk", { content: { type: "text", text: "resumed" } });
  assert.deepEqual(pins().at(-1)[1].params, { sessionId, state: "active" });

  await client("load", "session/load", { cwd: "/repo", sessionId });
  assert.equal(state().mode, "plan");
  await update("tool_call", { name: "run_command", toolCallId: "replay" });
  assert.equal(pins().length, 1);
  await result("load", { modes: { currentModeId: "default" } });
  assert.equal(state().mode, "writable");

  const before = state();
  await client("plan-mode", "session/set_mode", { sessionId, modeId: "plan" });
  await client("plan-config", "session/set_config_option", {
    sessionId,
    configId: "mode",
    value: "plan",
  });
  assert.deepEqual(state(), before);
  for (const id of ["plan-mode", "plan-config"]) {
    assert.equal(replies(id).length, 0);
    assert.equal(
      wire.find(([, frame]) => frame.id === id)[1].error.message,
      "mode_switch_requires_confinement",
    );
  }

  await client("prompt", "session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "hello" }],
  });
  assert.deepEqual(wire.at(-1).slice(0, 1), ["agent"]);
  assert.equal(wire.at(-1)[1].method, "session/prompt");
  assert.equal(wire.at(-2)[1].method, "_cowboy/direct_native_activity");
  proxy.hostSupportsCleanRecycle = true;
  proxy.staleModelCatalog = true;
  assert.equal(proxy.canRecycleWorker(proxy.pending.get("prompt")), false);
  proxy.staleModelCatalog = false;
  const promptPinCount = pins().length;
  await update("agent_message_chunk", { content: { type: "text", text: "active" } });
  assert.equal(pins().length, promptPinCount);

  const permission = (id) =>
    proxy.fromAgent({
      id,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: { name: "write_file", rawInput: { content: "original" } },
        options: [
          { kind: "allow_once", optionId: "once" },
          { kind: "allow_always", optionId: "always" },
        ],
      },
    });
  const answer = (id) =>
    proxy.fromClient({ id, result: { outcome: { outcome: "selected", optionId: "once" } } });
  await permission("native-1");
  assert.equal(replies("native-1").length, 0);
  const first = wire.at(-1)[1];
  assert.deepEqual(
    first.params.options.map(({ optionId }) => optionId),
    ["once"],
  );
  await answer(first.id);
  await answer(first.id);
  await permission("native-1");
  assert.equal(replies("native-1").length, 1);
  assert.equal(replies("native-1")[0][1].result.outcome.optionId, "once");

  await permission("native-2");
  const stale = wire.at(-1)[1];
  await client("switch", "session/set_mode", { sessionId, modeId: "auto" });
  assert.equal(state().mode, "plan");
  assert.ok(state().generation > before.generation);
  assert.ok(logs.includes("mode_generation_stale"));
  await answer(stale.id);
  assert.deepEqual(
    replies("native-2").map(([, frame]) => frame.result),
    [{ outcome: { outcome: "cancelled" } }],
  );
  await permission("native-3");
  assert.equal(replies("native-3")[0][1].result.outcome.outcome, "cancelled");
  await result("switch", {});
  assert.equal(state().mode, "writable");
  await update("current_mode_update", { currentModeId: "auto" });
  assert.equal(state().mode, "writable");
  assert.ok(pins().every(([, frame]) => frame.params.state === "active"));
});

test("read-only children require separate confinement before creating work", async (t) => {
  const { file, shim } = policy(t);
  file.validate(hooks, shim, env);
  const proxy = new AcpProxy({
    mode: "direct-native",
    directNativeModeFile: file,
    runtime: Promise.resolve({}),
  });
  proxy.subagents.supported = true;
  await assert.rejects(
    proxy.subagents.start("native", { typeName: "research" }),
    /child_confinement_unavailable/,
  );
  assert.deepEqual(
    [
      [true, true],
      [true, false],
      [false, true],
      [false, false],
    ].map(([write, mcp]) => childConfinement({ write, mcp })),
    [
      { fs: "writable", mcp: "full" },
      { fs: "writable", mcp: "disabled" },
      { fs: "read_only_separate", mcp: "read_only_filtered" },
      { fs: "read_only_separate", mcp: "disabled" },
    ],
  );
});

test("direct-native observes approved native completions and confined URL calls", async (t) => {
  const { proxy, wire, state, sessionId, update, replies, open, prompt } = await proxyFixture(t, {
    urlFetchConfined: true,
  });
  await open("default");
  await prompt();
  const turn = proxy.turns.get(sessionId);
  for (const [name, rawInput] of [
    ["write_file", { path: "/repo/file", content: "original" }],
    ["edit_file", { path: "/repo/file", old: "original", new: "updated" }],
    ["run_command", { command: "echo ok" }],
  ]) {
    const toolCallId = `tool-${name}`;
    await update("tool_call", { name, rawInput, toolCallId, status: "in_progress" });
    const id = `permission-${name}`;
    await proxy.fromAgent({
      id,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: { name, rawInput, toolCallId },
        options: [{ kind: "allow_once", optionId: "once" }],
      },
    });
    const ownerRequest = wire.at(-1)[1];
    assert.equal(ownerRequest.method, "session/request_permission");
    await proxy.fromClient({
      id: ownerRequest.id,
      result: { outcome: { outcome: "selected", optionId: "once" } },
    });
    assert.equal(replies(id)[0][1].result.outcome.optionId, "once");
    await update("tool_call_update", { toolCallId, status: "completed" });
    assert.equal(turn.violation, undefined);
    assert.deepEqual(turn.tools.get(toolCallId), { name, rawInput });
  }

  // Both announcements and updates can supply arguments. A later completion
  // omitting them must retain the most recent input for the same tool.
  for (const supplyOnUpdate of [false, true]) {
    const toolCallId = `url-${supplyOnUpdate}`;
    const rawInput = { Url: "https://example.org" };
    await update("tool_call", {
      name: "read_url_content",
      toolCallId,
      status: "in_progress",
      ...(supplyOnUpdate ? {} : { rawInput }),
    });
    if (supplyOnUpdate) await update("tool_call_update", { toolCallId, rawInput });
    await update("tool_call_update", { toolCallId, status: "completed" });
    assert.deepEqual(turn.tools.get(toolCallId), { name: "read_url_content", rawInput });
    assert.equal(turn.violation, undefined);
  }
  assert.equal(state().mode, "writable");
  assert.equal(
    wire.some(([, frame]) => frame.method === "session/cancel"),
    false,
  );
});

test("direct-native keeps stale replay input separate and denies actual plan-mode execution", async (t) => {
  const { proxy, wire, sessionId, update, open, prompt } = await proxyFixture(t, {
    urlFetchConfined: true,
  });
  await open("plan");
  await prompt();
  const turn = proxy.turns.get(sessionId);
  const rawInput = { Url: "https://example.org" };
  proxy.observeStaleReplayTool(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "replay-url",
    name: "read_url_content",
    status: "in_progress",
  });
  proxy.observeStaleReplayTool(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId: "replay-url",
    rawInput,
  });
  assert.deepEqual(proxy.staleReplayTools.get(turn).get("replay-url"), {
    name: "read_url_content",
    rawInput,
  });
  const childId = "child";
  const childTurn = { tools: new Map() };
  proxy.subagents.children.set(childId, { parent: sessionId });
  proxy.turns.set(childId, childTurn);
  proxy.observeStaleReplayTool(childId, {
    sessionUpdate: "tool_call",
    toolCallId: "child-url",
    name: "read_url_content",
    rawInput,
    status: "in_progress",
  });
  proxy.observeStaleReplayTool(childId, {
    sessionUpdate: "tool_call_update",
    toolCallId: "child-url",
    status: "completed",
  });
  assert.equal(childTurn.violation, undefined);
  proxy.subagents.children.delete(childId);
  proxy.turns.delete(childId);
  await update("tool_call_update", { toolCallId: "replay-url", status: "completed" });
  assert.equal(turn.violation, undefined);
  assert.equal(turn.tools.has("replay-url"), false);
  assert.equal(proxy.staleReplayTools.get(turn).has("replay-url"), false);
  await update("tool_call", {
    name: "run_command",
    toolCallId: "forbidden",
    rawInput: { command: "echo bad" },
    status: "in_progress",
  });
  assert.equal(turn.violation, undefined);
  await update("tool_call_update", { toolCallId: "forbidden", status: "completed" });
  assert.equal(turn.violation, "run_command");
  assert.ok(wire.some(([side, frame]) => side === "agent" && frame.method === "session/cancel"));
});

test("direct-native closing session cannot re-enable writable mode via late notifications", async (t) => {
  const { proxy, state, sessionId, client, result, update, replies, open } = await proxyFixture(t);
  await open("default");
  assert.equal(state().mode, "writable");
  await client("close", "session/close", { sessionId });
  assert.equal(replies("close")[0][1].method, "session/close");
  assert.equal(proxy.directNativeModeFile.owner, undefined);
  assert.equal(state().mode, "plan");
  await update("current_mode_update", { currentModeId: "default" });
  assert.equal(state().mode, "plan");
  await result("close", {});
  await update("config_option_update", { configOptions: [{ id: "mode", currentValue: "auto" }] });
  assert.equal(state().mode, "plan");
});

test("direct-native set_mode acknowledges empty successful replies, but empty config option replies stay restricted", async (t) => {
  for (const precedingUpdate of [false, true]) {
    const { state, sessionId, client, result, update, open } = await proxyFixture(t);
    await open("plan");
    await client("switch", "session/set_mode", { sessionId, modeId: "default" });
    assert.equal(state().mode, "plan");
    if (precedingUpdate) {
      await update("current_mode_update", { currentModeId: "default" });
      assert.equal(state().mode, "plan");
    }
    await result("switch", {});
    assert.equal(state().mode, "writable");
  }
  const { state, sessionId, client, result, update, open } = await proxyFixture(t);
  await open("plan");
  await client("switch", "session/set_config_option", {
    sessionId,
    configId: "mode",
    value: "default",
  });
  await update("current_mode_update", { currentModeId: "default" });
  assert.equal(state().mode, "plan");
  await result("switch", {});
  assert.equal(state().mode, "plan");
});
