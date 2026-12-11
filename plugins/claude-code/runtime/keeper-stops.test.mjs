import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { register } from "./context-mod.js";
import { keeperMirrorHooks, mirrorBridgePath } from "./keeper-mirrors.mjs";
import { bridge, NativeTaskStops, PermissionBroker } from "./launch.mjs";
import { startModBridge } from "./mod-bridge.mjs";
import { WorkspaceTools } from "./tools.mjs";

// Run the actual launcher's JSONL bridge against a scripted native process.
// The Mod and (for v2) the adapter hook use the real authenticated local HTTP
// bridge. Only the target process and native's replies are fixtures.
const writeFrame = (stream, frame) => stream.write(JSON.stringify(frame) + "\n");

async function until(check) {
  const deadline = performance.now() + 5000;
  for (;;) {
    const value = check();
    if (value) return value;
    assert.ok(performance.now() < deadline, "timed out waiting for fixture event");
    await new Promise(setImmediate);
  }
}

function capture(stream) {
  const frames = [];
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf("\n")) >= 0; ) {
      frames.push(JSON.parse(buffer.slice(0, end)));
      buffer = buffer.slice(end + 1);
    }
  });
  return frames;
}

function localFetch(url, { socketPath, method, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method, headers, path: new URL(url).pathname }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode,
          ok: res.statusCode >= 200 && res.statusCode < 300,
          text,
        }),
      );
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function fixture(t, id, { v2 = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "cowboy-keeper-stops-"));
  const statePath = join(directory, "state.json");
  const owner = "native-session";
  const nativeTaskId = "native-" + id;
  let closed = false;
  let collectHold;
  const connection = {
    sessionId: "keeper",
    async call(method, params, options) {
      if (method === "process/terminate") {
        assert.equal(params.processId, id);
        return {};
      }
      assert.equal(method, "process/read");
      assert.equal(params.processId, id);
      if (!options?.cleanup && collectHold) {
        collectHold.entered.resolve();
        await collectHold.release.promise;
      }
      return { chunks: [], exited: closed, closed, exitCode: closed ? 143 : null };
    },
  };
  const tools = new WorkspaceTools(
    connection,
    { workspace: { cwd: "/target" }, environment: { id: "fixture", incarnation: "lifetime" } },
    statePath,
  );
  await tools.load();
  // The model's 10 s collect window expires quickly in the fixture. The
  // reconciler has its normal independent timer and exit-proof logic.
  const collect = tools.collect.bind(tools);
  tools.collect = (job, timeout, limit) => collect(job, Math.min(timeout, 1), limit);
  const nativeCall = tools.nativeCall.bind(tools);
  tools.nativeCall = async (name, input, call) => {
    if (name !== "Bash") return nativeCall(name, input, call);
    tools.state.jobs[id] = { afterSeq: null, exited: false, command: input.command };
    await tools.save();
    return { result: { stdout: "running" }, task: { id, command: input.command } };
  };
  const stops = new NativeTaskStops(tools);
  const joins = [];
  const stop = stops.stop.bind(stops);
  stops.stop = (target) => {
    joins.push(target);
    return stop(target);
  };
  const broker = new PermissionBroker("default");
  const mod = await startModBridge(tools, {
    permissions: broker,
    stopTaskMirror: (target) => stops.stop(target),
  });
  const context = {
    schema: 1,
    nonce: "0".repeat(32),
    socketPath: mod.socketPath,
    bridgeToken: mod.token,
    descriptions: { Bash: "bash", TaskStop: "stop" },
    agents: {},
    targetCwd: "/target",
    runtimeCwd: "/runtime",
    hooks: { commands: [], tool: {} },
    targetHome: null,
    environment: "",
    git: null,
    instructionFiles: [],
    skills: {
      prefix: "cowboy-target:",
      entries: [],
      marker: "",
      omitted: [],
      bundled: [],
      unavailable: {},
    },
    mcp: { servers: [], omitted: [] },
    taskWait: "fixture-waiter",
  };
  const handlers = new Map();
  register((name, a, b) => {
    const entries = handlers.get(name) ?? [];
    entries.push(typeof a === "function" ? { fn: a } : { filter: a, fn: b });
    handlers.set(name, entries);
    return { catch() {} };
  });
  const localCalls = [];
  const $ = {
    env: { get: async () => "/fixture-context.json" },
    fs: { read: async () => JSON.stringify(context) },
    http: { fetch: localFetch },
    tool: {
      check: async () => ({ decision: "allow" }),
      call: async (input) => {
        localCalls.push(input);
        assert.equal(input.tool, "Bash", "model must not send its own native TaskStop");
        assert.equal(input.command, "fixture-waiter " + id);
        return { result: { backgroundTaskId: nativeTaskId } };
      },
    },
    session: { id: async () => owner },
  };
  const clientInput = new PassThrough();
  const clientOutput = new PassThrough();
  const child = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill() {
      this.stdout.end();
    },
  };
  const nativeFrames = capture(child.stdin);
  const clientFrames = capture(clientOutput);
  let running;
  t.after(async () => {
    connection.closed = true;
    clearTimeout(tools.cancelTimer);
    collectHold?.release.resolve();
    clientInput.end();
    child.stdout.end();
    await running?.catch(() => {});
    await mod.close();
    await tools.saves;
    child.stdin.destroy();
    clientOutput.destroy();
    await rm(directory, { recursive: true, force: true });
  });
  await handlers.get("session.start")[0].fn($, {}, (event) => event);
  running = bridge(child, tools, context, null, broker, null, mod.moduleReady, stops, {
    clientInput,
    clientOutput,
  });
  running.catch(() => {});
  const replyNative = (frame, subtype = "success") =>
    writeFrame(child.stdout, {
      type: "control_response",
      response: {
        subtype,
        request_id: frame.request_id,
        ...(subtype === "error" ? { error: "fixture refuses stop" } : {}),
      },
    });
  writeFrame(clientInput, {
    type: "control_request",
    request_id: "init",
    request: { subtype: "initialize" },
  });
  replyNative(await until(() => nativeFrames.find((frame) => frame.request_id === "init")));
  await until(() => clientFrames.find((frame) => frame.response?.request_id === "init"));
  const toolCall = handlers.get("tool.call")[0].fn;
  const invoke = (event) => toolCall($, event, () => assert.fail("unexpected local tool"));
  assert.equal(
    (
      await invoke({
        tool: "Bash",
        tool_use_id: "bash-" + id,
        command: "wait",
        run_in_background: true,
      })
    ).result.stdout,
    "running",
  );
  const target = { owner, id, generation: tools.state.jobs[id].mirror.generation };
  let serial = 0;
  const stopControl = async (nativeId) => {
    const requestId = "external-" + ++serial;
    writeFrame(clientInput, {
      type: "control_request",
      request_id: requestId,
      request: { subtype: "stop_task", task_id: nativeId },
    });
    return (
      await until(() => clientFrames.find((frame) => frame.response?.request_id === requestId))
    ).response;
  };
  let keeperStop;
  if (v2) {
    const nonce = join(directory, "turn-nonce.json");
    await writeFile(
      mirrorBridgePath(nonce),
      JSON.stringify({
        socketPath: mod.socketPath,
        token: mod.token,
      }),
      { mode: 0o600 },
    );
    keeperStop = () =>
      keeperMirrorHooks(nonce).stopKeeperTask(target, async (nativeId) => {
        const response = await stopControl(nativeId);
        assert.equal(response.subtype, "success");
      });
  }
  const nativeStops = () => nativeFrames.filter((frame) => frame.request?.subtype === "stop_task");
  return {
    id,
    nativeTaskId,
    tools,
    stops,
    joins,
    nativeStops,
    clientFrames,
    localCalls,
    target,
    closeTarget: () => (closed = true),
    holdCollect() {
      collectHold = { entered: Promise.withResolvers(), release: Promise.withResolvers() };
      return collectHold;
    },
    modelStop: () => invoke({ tool: "TaskStop", tool_use_id: "stop-" + ++serial, task_id: id }),
    deadline: (door = "delivery") =>
      handlers
        .get("session.append")
        .find((entry) => entry.filter?.door === door)
        .fn(
          $,
          {
            door,
            origin: { kind: "task-notification" },
            message: {
              content: `<task-notification><task-id>${nativeTaskId}</task-id><status>killed</status><summary>Background command "fixture-waiter" was stopped after reaching its background time limit</summary></task-notification>`,
            },
          },
          (event) => event,
        ),
    keeperStop,
    stopControl,
    replyNative,
    async status() {
      const report = await tools.keeperTaskList(owner);
      assert.equal(report.fresh, true);
      return report.tasks[0].status;
    },
    async acknowledged() {
      await until(() => tools.state.jobs[id].nativeStopAcknowledged);
      await tools.saves;
      assert.equal(
        JSON.parse(await readFile(statePath, "utf8")).jobs[id].nativeStopAcknowledged,
        true,
      );
    },
  };
}

test("v1 model TaskStop with late target confirmation sends exactly one internal native stop", {
  timeout: 10000,
}, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await fixture(t, "late");
  assert.match((await f.modelStop()).result.message, /Termination requested/);
  assert.equal(await f.status(), "stopping");
  assert.equal(f.nativeStops().length, 0);
  f.closeTarget();
  // No subsequent model or UI action: the target reconcile timer proves exit.
  t.mock.timers.tick(1000);
  const native = await until(() => f.nativeStops()[0]);
  assert.match(native.request_id, /^cowboy-internal-/);
  assert.deepEqual(native.request, { subtype: "stop_task", task_id: f.nativeTaskId });
  assert.equal(await f.status(), "stopping");
  f.replyNative(native);
  await f.acknowledged();
  assert.equal(await f.status(), "stopped");
  assert.equal(f.nativeStops().length, 1);
  assert.equal(f.localCalls.length, 1);
  assert.equal(f.clientFrames.length, 1, "internal stop response must stay private");
});

test("v2 auto-stop, model TaskStop and keeper Stop await the same native request", {
  timeout: 10000,
}, async (t) => {
  const f = await fixture(t, "concurrent", { v2: true });
  const acknowledge = f.tools.acknowledgeTaskMirrorStop.bind(f.tools);
  let acknowledgements = 0;
  f.tools.acknowledgeTaskMirrorStop = (...args) => {
    acknowledgements++;
    return acknowledge(...args);
  };
  const hold = f.holdCollect();
  const model = f.modelStop();
  await hold.entered.promise;
  f.closeTarget();
  await f.tools.reconcileCancellation(f.id);
  const native = await until(() => f.nativeStops()[0]);
  const keeper = f.keeperStop();
  hold.release.resolve();
  await until(() => f.joins.length >= 3);
  assert.equal(f.nativeStops().length, 1);
  assert.equal(await f.status(), "stopping");
  assert.equal(f.clientFrames.length, 1);
  f.replyNative(native);
  await keeper;
  assert.match((await model).result.message, /Successfully stopped/);
  await f.acknowledged();
  // A racing external receipt delivered after the auto-stop is idempotent.
  await f.keeperStop();
  assert.equal(await f.status(), "stopped");
  assert.equal(f.nativeStops().length, 1);
  assert.equal(f.localCalls.length, 1);
  assert.equal(acknowledgements, 1);
  assert.equal(
    f.clientFrames.some((frame) => frame.response?.request_id === native.request_id),
    false,
  );
});

for (const immediate of [true, false]) {
  test(`native deadline notification projects the target stop without a native control (immediate=${immediate})`, {
    timeout: 10000,
  }, async (t) => {
    const f = await fixture(t, "deadline-" + immediate, { v2: true });
    if (immediate) f.closeTarget();
    const notification = await f.deadline(immediate ? "prompt" : "delivery");
    assert.match(notification.message.content, new RegExp("<task-id>" + f.id + "</task-id>"));
    assert.equal(notification.message.content.includes("The target did not confirm"), !immediate);
    assert.equal(await f.status(), immediate ? "stopped" : "stopping");
    assert.equal((await f.stopControl(f.nativeTaskId)).subtype, "error");
    await assert.rejects(f.keeperStop(), /refused/);
    if (!immediate) {
      f.closeTarget();
      await f.tools.reconcileCancellations();
    }
    await f.acknowledged();
    assert.equal(await f.status(), "stopped");
    assert.equal((await f.stopControl(f.nativeTaskId)).subtype, "error");
    assert.equal(f.nativeStops().length, 0);
    assert.equal(f.localCalls.length, 1);
  });
}

test("native stop failure retries at 2 s doubling to 60 s without releasing the task", {
  timeout: 10000,
}, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await fixture(t, "retry");
  f.closeTarget();
  await f.tools.cancelTasks([f.id]);
  let native = await until(() => f.nativeStops()[0]);
  // A slow native reply is still the same flight, not a failed attempt.
  t.mock.timers.tick(120000);
  await new Promise(setImmediate);
  assert.equal(f.nativeStops().length, 1);
  for (const [index, delay] of [2000, 4000, 8000, 16000, 32000, 60000, 60000].entries()) {
    f.replyNative(native, "error");
    await until(() => {
      const entry = f.stops.entries.get(f.nativeTaskId);
      return entry?.timer && !entry.pending;
    });
    assert.equal(await f.status(), "stopping");
    assert.equal(f.tools.state.jobs[f.id].nativeStopAcknowledged, undefined);
    // Another user/keeper stop cannot evade the shared failed flight's backoff.
    assert.equal((await f.stopControl(f.nativeTaskId)).subtype, "error");
    t.mock.timers.tick(delay - 1);
    await new Promise(setImmediate);
    assert.equal(f.nativeStops().length, index + 1);
    t.mock.timers.tick(1);
    native = await until(() => f.nativeStops()[index + 1]);
  }
  f.replyNative(native);
  await f.acknowledged();
  assert.equal(await f.status(), "stopped");
  t.mock.timers.tick(120000);
  await new Promise(setImmediate);
  assert.equal(f.nativeStops().length, 8);
});

test("a deadline fences native stop retries even after a failed owner stop", {
  timeout: 10000,
}, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await fixture(t, "fenced");
  f.closeTarget();
  await f.tools.cancelTasks([f.id]);
  const native = await until(() => f.nativeStops()[0]);
  f.replyNative(native, "error");
  await until(() => f.stops.entries.get(f.nativeTaskId)?.timer);
  await f.deadline();
  await f.acknowledged();
  assert.equal(await f.status(), "stopped");
  t.mock.timers.tick(60000);
  await new Promise(setImmediate);
  assert.equal(f.nativeStops().length, 1);
});

test("retry a failed acknowledgement save without repeating the successful native stop", {
  timeout: 10000,
}, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await fixture(t, "receipt");
  const acknowledge = f.tools.acknowledgeTaskMirrorStop.bind(f.tools);
  let attempts = 0;
  f.tools.acknowledgeTaskMirrorStop = (...args) => {
    if (++attempts === 1) throw new Error("fixture save failed");
    return acknowledge(...args);
  };
  f.closeTarget();
  await f.tools.cancelTasks([f.id]);
  f.replyNative(await until(() => f.nativeStops()[0]));
  await until(() => f.stops.entries.get(f.nativeTaskId)?.timer);
  assert.equal(await f.status(), "stopping");
  t.mock.timers.tick(2000);
  await f.acknowledged();
  assert.equal(await f.status(), "stopped");
  assert.equal(attempts, 2);
  assert.equal(f.nativeStops().length, 1);
});
