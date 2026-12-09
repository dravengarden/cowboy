import { verifyExecutionCli } from "./bindings.mjs";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { namespaceMcpProcesses } from "./execution-mcp.mjs";
// The runtime build rewrites only this file's package import, so the
// launcher reaches the memory client through these re-exports.
import {
  callGuidance,
  MatrixClient,
  memoryConfiguration,
  sessionExtensions,
} from "@cowboy/memory-client";

export { callGuidance, memoryConfiguration, sessionExtensions };

// Core MCP uses the parent's gateway on the execution target. Native Codex
// owns environment placement; no runtime-host command or copied credential.
export function agentApiConfiguration({
  environmentId,
  cwd,
  callContext,
  servers = [],
  memoryServer,
  command = "cowboy",
} = {}) {
  if (!environmentId && !callContext) return [];
  if (environmentId && (typeof cwd !== "string" || !cwd.startsWith("/"))) {
    throw new Error("Remote Matrix MCP requires its target working directory");
  }
  const name = agentApiServerName(servers, memoryServer);
  // Only disable native servers that actually exist. A bare enabled=false
  // table for an absent server is not valid native MCP configuration.
  const configuration = ["cowboy", "matrix"].flatMap((server) =>
    servers.includes(server) &&
    server !== name &&
    !(server === "matrix" && memoryServer === "matrix")
      ? ["-c", `mcp_servers.${server}.enabled=false`]
      : [],
  );
  // An executor MCP needs an explicit target cwd. The empty context slot makes
  // native send an env object; the keeper replaces it with its own wiring.
  const placement = environmentId
    ? `environment_id=${JSON.stringify(environmentId)},cwd=${JSON.stringify(
        cwd,
      )},env={COWBOY_CALL_CONTEXT=""}`
    : 'env_vars=["MATRIX_CALL_CONTEXT","COWBOY_CALL_CONTEXT"]';
  return [
    ...configuration,
    "-c",
    `mcp_servers.${name}={command=${JSON.stringify(command)},args=["mcp"],${placement},enabled=true,tool_timeout_sec=75}`,
  ];
}

// Native config layers merge tables, including obsolete URL/env fields.
// Use a fresh name instead of mixing transports or inheriting stale wiring.
export function agentApiServerName(servers = [], memoryServer) {
  const names = new Set([...servers, memoryServer]);
  if (!names.has("matrix")) return "matrix";
  let name = "matrix_session";
  for (let suffix = 2; names.has(name); suffix++) {
    name = `matrix_session_${suffix}`;
  }
  return name;
}

/** The names of the servers natively configured for this launch, by asking
 * native itself; credentials and config files stay where they belong. */
function stripOtelConfigArgs(configuration) {
  const cleaned = [];
  for (let i = 0; i < configuration.length; i += 1) {
    if (
      configuration[i] === "-c" &&
      typeof configuration[i + 1] === "string" &&
      /^(?:otel|["']otel["'])(?:\.|=|\s*=)/.test(configuration[i + 1].trim())
    ) {
      i += 1;
      continue;
    }
    cleaned.push(configuration[i]);
  }
  return cleaned;
}

export function nativeMcpServers(executable, configuration) {
  const env = { ...process.env };
  delete env.COWBOY_PRIVATE_CODEX_REQUEST_OBSERVATION;
  const listing = spawnSync(
    executable,
    [...stripOtelConfigArgs(configuration), "mcp", "list", "--json"],
    {
      env,
      encoding: "utf8",
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    },
  );
  if (listing.status !== 0) {
    throw new Error("Matrix MCP could not enumerate native server names");
  }
  const entries = JSON.parse(listing.stdout);
  if (!Array.isArray(entries) || entries.some((entry) => typeof entry?.name !== "string")) {
    throw new Error("Matrix MCP received an invalid native server list");
  }
  return entries.map((entry) => ({ name: entry.name, enabled: entry.enabled !== false }));
}

export function nativeMcpServerNames(executable, configuration) {
  return nativeMcpServers(executable, configuration).map((entry) => entry.name);
}

/**
 * The exact native names of the MCP servers the bridge injects for a launch:
 * Cowboy MCP for executor or call-context sessions, and Matrix when its
 * backend tools are enabled. `listServers` returns the natively configured
 * names and runs only when Cowboy MCP needs a collision-free name.
 * Mirrors `runNative`, which assembles these servers.
 */
export function injectedMcpServerNames({ cowboy, memory, listServers }) {
  const names = [];
  const memoryServer =
    memory?.server !== "cowboy" && memory?.enableTools === true ? memory.server : undefined;
  if (cowboy) {
    names.push(agentApiServerName(listServers(), memoryServer));
  }
  if (memoryServer) names.push(memoryServer);
  return names;
}

export function codexObservation(message) {
  if (message.method !== "item/completed") return null;
  const item = message.params?.item;
  if (item?.type === "agentMessage") return ["assistant", item.text];
  if (item?.type === "commandExecution") {
    return [
      "tool",
      JSON.stringify({
        command: item.command,
        exitCode: item.exitCode,
        output: item.aggregatedOutput,
      }),
    ];
  }
  if (item?.type === "fileChange") {
    return ["tool", JSON.stringify({ status: item.status, changes: item.changes })];
  }
  return null;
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
async function send(stream, message) {
  if (!stream.write(JSON.stringify(message) + "\n")) {
    await once(stream, "drain");
  }
}

export async function memoryNative(args) {
  const execution = await import("./cowboy-execution.mjs");
  const original = process.env.COWBOY_EXECUTION_DESCRIPTOR;
  const descriptor = process.env.COWBOY_EXECUTION_DESCRIPTOR
    ? await execution.readExecutionDescriptor(process.env.COWBOY_EXECUTION_DESCRIPTOR)
    : undefined;
  if (!descriptor) return await runNative(args, execution);
  const relay = await namespaceMcpProcesses(descriptor);
  let directory;
  try {
    directory = await mkdtemp(join(tmpdir(), "cowboy-codex-mcp-"));
    const path = join(directory, "execution.json");
    await writeFile(path, JSON.stringify(relay.descriptor), { mode: 0o600 });
    process.env.COWBOY_EXECUTION_DESCRIPTOR = path;
    return await runNative(args, execution, descriptor);
  } finally {
    process.env.COWBOY_EXECUTION_DESCRIPTOR = original;
    relay.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

export function shouldSkipDelegationMemoryRecall(env = process.env) {
  return (
    env?.COWBOY_PRIVATE_DELEGATION_PROFILE === "executor-v1" &&
    env?.COWBOY_CODEX_DELEGATION_MEMORY_RECALL !== "1"
  );
}

export async function handleTurnStartMemory(message, memory, env = process.env) {
  const inputs = message.params?.input ?? [];
  const query = inputs
    .filter((item) => item.type === "text")
    .map((item) => item.text)
    .join("\n");
  if (shouldSkipDelegationMemoryRecall(env)) {
    // Preserve steering turn boundaries and user-turn observation evidence
    // without performing recall or injecting dynamic prefix text.
    await memory.finish();
    memory.add("user", query);
    return;
  }
  const context = await memory.begin(query);
  if (context) {
    message.params.input = [
      {
        type: "text",
        text: context,
        text_elements: [],
      },
      ...inputs,
    ];
  }
}

export function alternateMemoryServerDisableArguments(server, nativeServers = []) {
  if (server !== "zion" && server !== "matrix") return [];
  const legacy = server === "zion" ? "matrix" : "zion";
  return nativeServers.includes(legacy) ? ["-c", `mcp_servers.${legacy}.enabled=false`] : [];
}

async function runNative(args, execution, descriptor) {
  const config = await memoryConfiguration("codex");
  const callContext = process.env.MATRIX_CALL_CONTEXT ?? process.env.COWBOY_CALL_CONTEXT;
  const configuration = JSON.parse(process.env.COWBOY_PRIVATE_CODEX_ARGUMENTS ?? "[]");
  const nativeNames = process.env.COWBOY_PRIVATE_CODEX_MCP_NAMES
    ? JSON.parse(process.env.COWBOY_PRIVATE_CODEX_MCP_NAMES)
    : descriptor || callContext || config?.tools
      ? nativeMcpServerNames(process.env.COWBOY_PRIVATE_CODEX_EXECUTABLE, configuration)
      : [];
  const extensions = await sessionExtensions();
  const command =
    extensions?.mcp == null
      ? "cowboy"
      : await verifyExecutionCli(descriptor, extensions.mcp.command);
  configuration.push(
    ...agentApiConfiguration({
      command,
      environmentId: descriptor?.binding.environment.id,
      cwd: descriptor?.binding.workspace.cwd,
      callContext,
      servers: nativeNames,
      memoryServer: config?.enableTools ? config.server : undefined,
    }),
  );
  process.env.COWBOY_PRIVATE_CODEX_ARGUMENTS = JSON.stringify(configuration);
  // A reserved name or any other unusable memory leaves the session without it.
  const memory = config?.server === "cowboy" ? null : await MatrixClient.open(config, descriptor);
  if (!memory) return await execution.main(args);
  const mcp = memory.mcp();
  configuration.push("-c", "memories.generate_memories=false", "-c", "memories.use_memories=false");
  // The backend's MCP tools are exposed only when the session enables them.
  if (memory.tools) {
    configuration.push(...alternateMemoryServerDisableArguments(config.server, nativeNames));
    const server = "mcp_servers." + config.server;
    configuration.push(
      "-c",
      server + ".url=" + JSON.stringify(mcp.url),
      "-c",
      server + '.env_http_headers={Authorization="COWBOY_MATRIX_AUTHORIZATION"}',
      "-c",
      server +
        '.http_headers={"X-Zion-Binding"=' +
        JSON.stringify(mcp.headers["X-Zion-Binding"]) +
        ' ,"X-Matrix-Binding"=' +
        JSON.stringify(mcp.headers["X-Matrix-Binding"]) +
        "}",
      // Only the tools the installed backend declares are exposed.
      "-c",
      server + ".enabled_tools=" + JSON.stringify(config.tools),
    );
  }
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./cowboy-execution.mjs", import.meta.url)), ...args],
    {
      env: {
        ...process.env,
        COWBOY_PRIVATE_CODEX_ARGUMENTS: JSON.stringify(configuration),
        COWBOY_MATRIX_AUTHORIZATION: mcp.headers.Authorization,
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => child.kill(signal));
  }
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  const input = (async () => {
    for await (const message of frames(process.stdin)) {
      if (["thread/start", "thread/resume", "thread/fork"].includes(message.method)) {
        message.params ??= {};
        message.params.config = {
          ...message.params.config,
          "memories.generate_memories": false,
          "memories.use_memories": false,
        };
      }
      if (message.method === "turn/start") {
        await handleTurnStartMemory(message, memory, process.env);
      }
      await send(child.stdin, message);
    }
    child.stdin.end();
  })();
  const output = (async () => {
    for await (const message of frames(child.stdout)) {
      const observation = codexObservation(message);
      if (observation) memory.add(...observation);
      if (message.method === "turn/completed") await memory.finish();
      await send(process.stdout, message);
    }
  })();
  Promise.all([input, output]).catch(() => {
    process.stderr.write("Matrix session delivery failed; inspect its private queue\n");
    child.kill("SIGTERM");
  });
  try {
    process.exitCode = await exit;
  } finally {
    process.stdin.destroy();
    await memory.close();
  }
}
