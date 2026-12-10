// Agy's stdio MCP transport for the session's Machine-local memory relay.
// No credential in argv, or in the agy environment; the bridge reopens the
// private session-extension descriptor just as the native memory client does.
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  canonicalMemoryMcpPath,
  MEMORY_TOOLS,
  sessionExtensions,
  supportsMemoryProtocol,
} from "@cowboy/memory-client";

const MAX_BODY = 1024 * 1024;
const METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "tools/list",
  "tools/call",
  "resources/list",
  "resources/templates/list",
  "resources/read",
]);

export function memoryRelay(memory) {
  if (!supportsMemoryProtocol(memory?.protocol)) return undefined;
  const server = memory.plugin?.id;
  const token = memory.relay?.token;
  const mcpPath = canonicalMemoryMcpPath(memory.mcp_path);
  const tools = Array.isArray(memory.tools) ? memory.tools : [];
  try {
    const url = new URL(memory.relay.endpoint);
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/" ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      typeof token !== "string" ||
      !token ||
      /[\s\x00-\x1f\x7f]/u.test(token) ||
      server !== "zion" ||
      !mcpPath ||
      !tools.every((tool) => MEMORY_TOOLS.includes(tool))
    )
      return undefined;
    return { server, endpoint: url.origin, token, mcpPath, tools };
  } catch {
    return undefined;
  }
}

const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

async function readText(response) {
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body ?? []) {
    length += chunk.length;
    if (length > MAX_BODY) throw new Error("Memory MCP response exceeds limit");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseReply(text, contentType, expectedId) {
  const isEventStream =
    typeof contentType === "string" && contentType.toLowerCase().includes("text/event-stream");
  if (!isEventStream) return JSON.parse(text);
  let fallback;
  for (const event of text.split(/\r?\n\r?\n/u)) {
    const data = event
      .split(/\r?\n/u)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
      .trim();
    if (!data) continue;
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      continue;
    }
    if (parsed?.id === expectedId) return parsed;
    if (fallback === undefined) fallback = parsed;
  }
  if (fallback !== undefined) return fallback;
  throw new Error("Memory MCP event stream contained no JSON-RPC reply");
}

function errorReply(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export async function runMemoryMcp({
  input = process.stdin,
  output = process.stdout,
  extensionsPath = process.env.COWBOY_SESSION_EXTENSIONS,
  transport = fetch,
} = {}) {
  const extensions = await sessionExtensions({ path: extensionsPath ?? "" });
  const relay = memoryRelay(extensions?.memory);
  if (!relay || extensions.memory.enable_tools !== true || !relay.tools.length) return 1;
  const admitted = new Set(relay.tools);
  let version = DEFAULT_PROTOCOL_VERSION;
  let sessionId;
  const send = (message) => output.write(`${JSON.stringify(message)}\n`);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    let request;
    try {
      if (Buffer.byteLength(line) > MAX_BODY) throw new Error("input");
      request = JSON.parse(line);
    } catch {
      send(errorReply(null, -32700, "Invalid memory MCP request"));
      continue;
    }
    const id = request?.id;
    const method = request?.method;
    if (method === "ping" && id !== undefined) {
      send({ jsonrpc: "2.0", id, result: {} });
      continue;
    }
    if (!METHODS.has(method) || (method === "tools/call" && !admitted.has(request.params?.name))) {
      if (id !== undefined)
        send(errorReply(id, -32601, "Memory MCP method or tool is not available"));
      continue;
    }
    const name =
      method === "tools/call"
        ? request.params.name
        : method === "resources/read"
          ? request.params?.uri
          : undefined;
    try {
      const response = await transport(new URL(relay.mcpPath, relay.endpoint), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(method === "tools/call" ? 60_000 : 10_000),
        headers: {
          Authorization: `Bearer ${relay.token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "Mcp-Method": method,
          "Mcp-Protocol-Version": version,
          ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
          ...(typeof name === "string" ? { "Mcp-Name": name } : {}),
        },
        body: line,
      });
      const returnedSession = response.headers?.get?.("mcp-session-id");
      if (
        typeof returnedSession === "string" &&
        returnedSession &&
        !/[\s\x00-\x1f\x7f]/u.test(returnedSession) &&
        returnedSession.length <= 256
      ) {
        sessionId = returnedSession;
      }
      if (id === undefined) {
        await response.body?.cancel();
        continue;
      }
      const reply = parseReply(
        await readText(response),
        response.headers?.get?.("content-type"),
        id,
      );
      if (reply?.id !== id || (!response.ok && !reply.error))
        throw new Error("Memory MCP unavailable");
      if (
        method === "initialize" &&
        typeof reply.result?.protocolVersion === "string" &&
        /^[A-Za-z0-9_.-]{1,128}$/u.test(reply.result.protocolVersion)
      ) {
        version = reply.result.protocolVersion;
      }
      if (method === "tools/list" && Array.isArray(reply.result?.tools)) {
        reply.result.tools = reply.result.tools.filter((tool) => admitted.has(tool?.name));
      }
      send(reply);
    } catch {
      // A failed call is not retried: the relay may have performed an effect.
      if (id !== undefined) send(errorReply(id, -32603, "Memory MCP relay unavailable"));
    }
  }
  return 0;
}

function isEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isEntrypoint()) {
  process.exitCode = await runMemoryMcp();
}
