import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runProxy } from "./launch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { runtime } = JSON.parse(
  readFileSync(join(here, "../../../../plugins/antigravity/provider.json"), "utf8"),
);
const nativeArgs = runtime.arguments.map((arg) =>
  arg === "--cowboy-execution-mode=split-execution"
    ? runtime.environment.COWBOY_ANTIGRAVITY_COLOCATED_ARGUMENT
    : arg,
);

function fixture(t, { args = nativeArgs, descriptor, badHooks = false } = {}) {
  const root = realpathSync(mkdtempSync("/tmp/agy-native-"));
  const home = join(root, "home");
  const cwd = join(root, "worktree");
  for (const path of [home, cwd]) mkdirSync(path);
  const agy = join(root, "agy");
  const marker = join(root, "started");
  writeFileSync(
    agy,
    `#!/bin/sh\ntouch "${marker}"\nexec "${process.execPath}" "${join(here, "testdata/fake-native-agy.mjs")}" "$@"\n`,
    { mode: 0o700 },
  );
  const hooks = badHooks ? join(root, "bad-hooks.json") : join(here, "hooks.json");
  if (badHooks) writeFileSync(hooks, "{}");
  const input = new PassThrough();
  const output = new PassThrough();
  let connected = false;
  const run = runProxy({
    paths: {
      direct: true,
      archive: root,
      agy,
      hooks,
      settings: join(here, "settings.json"),
      hook: join(here, "hook.mjs"),
    },
    environment: {
      HOME: home,
      PATH: "/machine/native/bin:/usr/bin:/bin",
      TMPDIR: root,
      COWBOY_EXECUTION_DESCRIPTOR: descriptor,
    },
    cwd,
    args,
    input,
    output,
    connect: async () => {
      connected = true;
      throw new Error("native launch must not open an execution connection");
    },
  });
  const close = async () => {
    input.end();
    return await run;
  };
  t.after(async () => {
    await close();
    rmSync(root, { recursive: true, force: true });
  });
  const frames = [];
  const waiting = new Set();
  let buffered = "";
  output.on("data", (chunk) => {
    buffered += chunk;
    while (buffered.includes("\n")) {
      const newline = buffered.indexOf("\n");
      frames.push(JSON.parse(buffered.slice(0, newline)));
      buffered = buffered.slice(newline + 1);
      for (const wake of waiting) wake();
    }
  });
  function waitFor(predicate) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(wake);
        reject(new Error("ACP response timeout"));
      }, 10000);
      const wake = () => {
        const found = frames.find(predicate);
        if (!found) return;
        clearTimeout(timer);
        waiting.delete(wake);
        resolve(found);
      };
      waiting.add(wake);
      wake();
    });
  }
  const send = (message) => input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  let next = 0;
  const call = (method, params) => {
    const id = ++next;
    send({ id, method, params });
    return waitFor((message) => message.id === id && !message.method);
  };
  return { home, cwd, marker, close, call, waitFor, send, frames, connected: () => connected };
}

test("direct-native launch validates hooks, opens the worktree, and forwards native permission without a facade", async (t) => {
  const f = fixture(t);
  const initialized = await f.call("initialize", { protocolVersion: 1 });
  assert.equal(initialized.result.cwd, f.cwd);
  assert.equal(initialized.result.home, f.home);
  assert.match(initialized.result.path, /:\/machine\/native\/bin:/);
  assert.equal(initialized.result.profile, "direct-native");
  assert.equal(initialized.result.descriptor, null);
  assert.equal(initialized.result.mode, "plan");
  const settings = JSON.parse(
    readFileSync(join(f.home, ".gemini/antigravity-cli/settings.json"), "utf8"),
  );
  assert.equal(settings.allowNonWorkspaceAccess, true);
  assert.ok(!settings.permissions.deny.includes("command(*)"));
  assert.ok(!settings.permissions.deny.includes("write_file(*)"));
  assert.ok(settings.permissions.deny.includes("read_url(*)"));
  assert.ok(settings.permissions.deny.includes("download_url(*)"));

  const wrong = await f.call("session/new", { cwd: f.home, mcpServers: [] });
  assert.match(wrong.error.message, /cwd differs from the bound worktree/);
  const opened = await f.call("session/new", { cwd: f.cwd, mcpServers: [] });
  assert.equal(opened.result.seen.cwd, f.cwd);
  assert.deepEqual(opened.result.seen.mcpServers, []);
  assert.equal(opened.result.seen._meta?.antigravity?.systemPrompt, undefined);
  assert.equal(opened.result.initialPolicy, "plan_mode_refused");
  const sessionId = opened.result.sessionId;
  const loaded = await f.call("session/load", { sessionId, cwd: f.cwd, mcpServers: [] });
  assert.equal(loaded.result.sessionId, sessionId);
  assert.equal(loaded.result.initialPolicy, "plan_mode_refused");

  const plan = await f.call("session/set_mode", { sessionId, modeId: "plan" });
  assert.equal(plan.error.message, "mode_switch_requires_confinement");

  const prompt = f.call("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "fixture" }],
  });
  const permission = await f.waitFor((frame) => frame.method === "session/request_permission");
  const nativeFile = join(f.cwd, "native.txt");
  assert.equal(existsSync(nativeFile), false);
  assert.equal(permission.params.toolCall.name, "write_file");
  assert.deepEqual(
    permission.params.options.map((option) => option.optionId),
    ["once", "reject"],
  );
  assert.deepEqual(permission.params.toolCall.rawInput, {
    path: "native.txt",
    content: "native fixture\n",
  });
  const activity = f.frames.find((frame) => frame.method === "_cowboy/direct_native_activity");
  assert.deepEqual(activity.params, { sessionId, state: "active" });
  assert.ok(f.frames.indexOf(activity) < f.frames.indexOf(permission));
  f.send({ id: permission.id, result: { outcome: { outcome: "selected", optionId: "once" } } });
  assert.equal((await prompt).result.stopReason, "end_turn");
  assert.equal(readFileSync(nativeFile, "utf8"), "native fixture\n");
  assert.equal(f.connected(), false);
  assert.ok(
    f.frames
      .filter((frame) => frame.method === "_cowboy/direct_native_activity")
      .every((frame) => frame.params.state === "active"),
  );
  assert.equal(await f.close(), 0);
});

test("direct-native rejects a managed or remote binding and an invalid hook before spawning agy", async (t) => {
  for (const options of [
    { descriptor: "/remote/descriptor" },
    { args: [...nativeArgs, "--cowboy-managed-profile=read-only-v1"] },
    { badHooks: true },
  ]) {
    const f = fixture(t, options);
    const result = await f.call("initialize", { protocolVersion: 1 });
    assert.match(
      result.error.message,
      /cowboy_antigravity_unavailable: (direct-native|hook_configuration_invalid)/,
    );
    assert.equal(await f.close(), 64);
    assert.equal(existsSync(f.marker), false);
    assert.equal(f.connected(), false);
  }
});
