import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// The runtime build rewrites only this file's package import; other launcher
// modules reach the memory client through these re-exports.
import {
  callGuidance,
  MatrixClient,
  MEMORY_TOOLS,
  memoryConfiguration,
  memoryToolNames,
  sessionExtensions,
} from "@cowboy/memory-client";
export { callGuidance, MatrixClient, memoryConfiguration, memoryToolNames, sessionExtensions };
// Legacy Matrix enrollment without a session-extension descriptor.
export const MATRIX_TOOLS = MEMORY_TOOLS.map((tool) => "mcp__matrix__" + tool);

export function localControlPlaneName(callContext, memoryServer) {
  return callContext ? (memoryServer === "matrix" ? "cowboy" : "matrix") : undefined;
}

const CONTROL_MCP = { command: "cowboy", args: ["mcp"] };

function nativeOption(args, name) {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return undefined;
  const joined = args[index] !== name;
  return { index, joined, value: joined ? args[index].slice(name.length + 1) : args[index + 1] };
}

function initializeSettings(args) {
  return nativeOption(args, "--initialize-fields")?.value?.split(",").includes("settings");
}

function denyLegacyControlPlane(settings = {}) {
  if (
    !settings ||
    typeof settings !== "object" ||
    Array.isArray(settings) ||
    (settings.deniedMcpServers !== undefined && !Array.isArray(settings.deniedMcpServers))
  ) {
    throw new Error("Invalid native Claude flag settings");
  }
  const denied = settings.deniedMcpServers ?? [];
  return {
    ...settings,
    deniedMcpServers: denied.some((entry) => entry?.serverName === "cowboy")
      ? denied
      : [...denied, { serverName: "cowboy" }],
  };
}

// Claude's native server deny-list is invocation-scoped. Preserve the SDK's
// delivery choice: settings sent in initialize must NOT also get --settings.
// Other flag settings are copied into the private stage, never edited in place.
export async function localControlPlaneArguments(args, core, stage) {
  if (core !== "matrix" || initializeSettings(args)) return args;
  const option = nativeOption(args, "--settings");
  let settings = {};
  if (option) {
    try {
      const value = option.value;
      if (!value.trimStart().startsWith("{")) {
        const info = await stat(value);
        if (!info.isFile() || info.size > 4 * 1024 * 1024) throw new Error("settings file");
        settings = JSON.parse(await readFile(value, "utf8"));
      } else {
        settings = JSON.parse(value);
      }
    } catch {
      throw new Error("Invalid native Claude flag settings");
    }
  }
  const path = join(stage, "matrix-control-settings.json");
  await writeFile(path, JSON.stringify(denyLegacyControlPlane(settings)), { mode: 0o600 });
  if (!option) return [...args, "--settings", path];
  const forwarded = [...args];
  forwarded[option.joined ? option.index : option.index + 1] = option.joined
    ? "--settings=" + path
    : path;
  return forwarded;
}

export function localControlPlaneInitialize(frame, args, core) {
  if (
    core !== "matrix" ||
    frame.type !== "control_request" ||
    frame.request?.subtype !== "initialize"
  )
    return frame;
  const request = { ...frame.request };
  if (initializeSettings(args)) request.settings = denyLegacyControlPlane(request.settings);
  // An SDK caller's stale explicit Matrix entry must not replace the bound
  // control plane. Other native servers (including Zion) are left alone.
  if (request.mcpServers && Object.hasOwn(request.mcpServers, "matrix")) {
    request.mcpServers = { ...request.mcpServers, matrix: CONTROL_MCP };
  }
  return { ...frame, request };
}

export function claudePrompt(frame) {
  const content = frame.message?.content;
  return typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter((item) => item.type === "text")
          .map((item) => item.text)
          .join("\n")
      : "";
}
export function claudeObservation(frame) {
  if (frame.type !== "assistant") return null;
  const text = claudePrompt(frame);
  return text ? ["assistant", text] : null;
}

async function* frames(stream) {
  let pending = "";
  stream.setEncoding("utf8");
  for await (const chunk of stream) {
    pending += chunk;
    if (Buffer.byteLength(pending) > 32 * 1024 * 1024) {
      throw new Error("Native frame exceeds limit");
    }
    let newline;
    while ((newline = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      if (line.trim()) yield JSON.parse(line);
    }
  }
  if (pending.trim()) throw new Error("Incomplete native frame");
}
async function send(stream, frame) {
  if (!stream.write(JSON.stringify(frame) + "\n")) await once(stream, "drain");
}

// Local sessions retain the upstream ACP tool surface. The remote Mods facade
// uses the same memory client but still owns every project tool separately.
export async function localMemoryNative(executable, args) {
  const configured = await memoryConfiguration("claude");
  // A reserved name leaves the session without memory, like any other fault.
  const config = configured?.server === "cowboy" ? null : configured;
  const memory = await MatrixClient.open(config);
  const core = localControlPlaneName(
    process.env.MATRIX_CALL_CONTEXT ?? process.env.COWBOY_CALL_CONTEXT,
    memory?.tools ? config.server : undefined,
  );
  const stage = await mkdtemp(join(tmpdir(), "cowboy-matrix-"));
  const mcp = join(stage, "mcp.json");
  await writeFile(
    mcp,
    JSON.stringify({
      mcpServers: {
        ...(memory?.tools ? { [config.server]: memory.mcp() } : {}),
        ...(core ? { [core]: CONTROL_MCP } : {}),
      },
    }),
    { mode: 0o600 },
  );
  let nativeArgs;
  try {
    nativeArgs = await localControlPlaneArguments(args, core, stage);
  } catch (error) {
    await memory?.close();
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
  const bridge = Boolean(memory || core === "matrix");
  const child = spawn(executable, [...nativeArgs, "--mcp-config", mcp], {
    env: {
      ...process.env,
      ...(memory ? { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } : {}),
    },
    stdio: bridge ? ["pipe", "pipe", "inherit"] : "inherit",
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => child.kill(signal));
  }
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  if (!bridge) {
    try {
      process.exitCode = await exit;
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    return;
  }
  const input = (async () => {
    for await (const incoming of frames(process.stdin)) {
      const frame = localControlPlaneInitialize(incoming, args, core);
      if (memory && frame.type === "user") {
        const prompt = claudePrompt(frame);
        if (prompt.trim() && !prompt.trimStart().startsWith("/")) {
          const context = await memory.begin(prompt);
          if (context) {
            const content = frame.message.content;
            frame.message.content = [
              { type: "text", text: context },
              ...(typeof content === "string" ? [{ type: "text", text: content }] : content),
            ];
          }
        }
      }
      await send(child.stdin, frame);
    }
    child.stdin.end();
  })();
  const output = (async () => {
    for await (const frame of frames(child.stdout)) {
      const observation = claudeObservation(frame);
      if (observation) memory?.add(...observation);
      if (memory && frame.type === "result" && !frame.local_command) {
        await memory.finish();
      }
      await send(process.stdout, frame);
    }
  })();
  Promise.all([input, output]).catch(() => {
    process.stderr.write(
      memory
        ? "Matrix session delivery failed; inspect its private queue\n"
        : "Matrix session bridge failed\n",
    );
    child.kill("SIGTERM");
  });
  try {
    process.exitCode = await exit;
  } finally {
    process.stdin.destroy();
    await memory?.close();
    await rm(stage, { recursive: true, force: true });
  }
}
