// Vendored from dravengarden/matrix-pi@8ed0d09 (just bundle): packages/extension/src/index.ts.
// Do not edit here; change matrix-pi and re-vendor.
// packages/extension/src/index.ts
import {
  isToolCallEventType,
  VERSION as PI_VERSION
} from "@earendil-works/pi-coding-agent";

// packages/protocol/src/config.ts
var CONFIG_ENV = "MATRIX_PI_CONFIG";
var ConfigError = class extends Error {
  name = "ConfigError";
};
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function absoluteList(value, field, allowEmpty) {
  if (!Array.isArray(value) || !allowEmpty && value.length === 0) {
    throw new ConfigError(`${field} must be a${allowEmpty ? "n" : " non-empty"} array`);
  }
  return value.map((entry) => {
    if (typeof entry !== "string" || !entry.startsWith("/")) {
      throw new ConfigError(`${field} entries must be absolute paths`);
    }
    return entry;
  });
}
function parseConfig(raw) {
  if (raw === void 0 || raw === "") throw new ConfigError(`${CONFIG_ENV} is not set`);
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ConfigError(`${CONFIG_ENV} is not valid JSON`);
  }
  if (!isRecord(value) || value.v !== 1) throw new ConfigError("unsupported config version");
  if (typeof value.session !== "string" || value.session === "") {
    throw new ConfigError("session is required");
  }
  if (typeof value.socket !== "string" || !value.socket.startsWith("/")) {
    throw new ConfigError("socket must be an absolute path");
  }
  const allowed = value.allowedProviders;
  if (!Array.isArray(allowed) || allowed.length === 0 || allowed.some((entry) => typeof entry !== "string" || entry === "")) {
    throw new ConfigError("allowedProviders must be a non-empty string array");
  }
  if (value.promptCacheKey !== void 0 && (typeof value.promptCacheKey !== "string" || !/^mpi-[0-9a-f]{32}$/.test(value.promptCacheKey))) {
    throw new ConfigError("invalid promptCacheKey");
  }
  if (value.readOnly !== void 0 && typeof value.readOnly !== "boolean") {
    throw new ConfigError("readOnly must be boolean");
  }
  const writeRoots = absoluteList(value.writeRoots, "writeRoots", value.readOnly === true);
  if (value.readOnly === true && writeRoots.length !== 0) {
    throw new ConfigError("read-only profile must have empty writeRoots");
  }
  return {
    v: 1,
    ...value.readOnly === void 0 ? {} : { readOnly: value.readOnly },
    ...value.promptCacheKey === void 0 ? {} : { promptCacheKey: value.promptCacheKey },
    session: value.session,
    socket: value.socket,
    allowedProviders: allowed,
    writeRoots,
    protectedRoots: absoluteList(value.protectedRoots, "protectedRoots", true),
    ...value.privateRoots === void 0 ? {} : { privateRoots: absoluteList(value.privateRoots, "privateRoots", true) }
  };
}

// packages/protocol/src/headers.ts
var GATEWAY_HEADERS_ENV = "ANTHROPIC_CUSTOM_HEADERS";
function parseHeaderLines(raw) {
  const headers = {};
  for (const line of (raw ?? "").split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (name !== "" && value !== "") headers[name] = value;
  }
  return headers;
}

// packages/protocol/src/index.ts
var PROTOCOL_VERSION = 1;
var MCP_CALL_TIMEOUT_MS = 12e4;
var PI_BUILTIN_TOOL_NAMES = /* @__PURE__ */ new Set([
  "read",
  "bash",
  "powershell",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
  "codemode",
  "tool_search",
  "read_mcp_resource",
  "list_mcp_resources"
]);
var READ_ONLY_BUILTINS = ["read", "grep", "find", "ls"];
var READ_ONLY_TOOLS = /* @__PURE__ */ new Set([
  ...READ_ONLY_BUILTINS,
  "matrix_read",
  "matrix_status",
  "matrix_receipt",
  "memory_search",
  "memory_get"
]);
var FRAME_KINDS = /* @__PURE__ */ new Set([
  "hello",
  "tool_manifest",
  "tool_invoke",
  "tool_result",
  "context_items",
  "delivery_state",
  "prefix_fingerprint",
  "model_request",
  "turn_settled",
  "usage",
  "invalidation",
  "refusal"
]);
var ProtocolError = class extends Error {
  name = "ProtocolError";
};
function encodeFrame(frame) {
  return `${JSON.stringify(frame)}
`;
}
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonemptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}
function onlyKeys(value, keys) {
  return Object.keys(value).every((key) => keys.includes(key));
}
function isRelayedTool(value) {
  return isRecord2(value) && onlyKeys(value, ["name", "description", "inputSchema"]) && nonemptyString(value.name) && typeof value.description === "string" && isRecord2(value.inputSchema) && value.inputSchema.type === "object" && (value.inputSchema.properties === void 0 || isRecord2(value.inputSchema.properties) && Object.values(value.inputSchema.properties).every(
    (schema) => isRecord2(schema) || typeof schema === "boolean"
  )) && (value.inputSchema.required === void 0 || Array.isArray(value.inputSchema.required) && value.inputSchema.required.every((name) => typeof name === "string"));
}
function isToolManifest(value) {
  return Array.isArray(value) && value.every(isRelayedTool) && value.every((tool, index) => index === 0 || value[index - 1].name < tool.name);
}
function isToolContent(value) {
  if (!isRecord2(value)) return false;
  if (value.type === "text") {
    return onlyKeys(value, ["type", "text"]) && typeof value.text === "string";
  }
  return value.type === "image" && onlyKeys(value, ["type", "data", "mimeType"]) && typeof value.data === "string" && nonemptyString(value.mimeType);
}
function validateToolBody(body) {
  switch (body.kind) {
    case "tool_manifest":
      if (!onlyKeys(body, ["kind", "tools"]) || !isToolManifest(body.tools)) {
        throw new ProtocolError("invalid tool manifest");
      }
      break;
    case "tool_invoke":
      if (!onlyKeys(body, ["kind", "callId", "name", "arguments"]) || !nonemptyString(body.callId) || !nonemptyString(body.name) || !isRecord2(body.arguments)) {
        throw new ProtocolError("invalid tool invocation");
      }
      break;
    case "tool_result":
      if (!onlyKeys(body, ["kind", "callId", "isError", "content"]) || !nonemptyString(body.callId) || typeof body.isError !== "boolean" || !Array.isArray(body.content) || !body.content.every(isToolContent)) {
        throw new ProtocolError("invalid tool result");
      }
      break;
  }
}
function parseFrame(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    throw new ProtocolError("frame is not valid JSON");
  }
  if (!isRecord2(value)) throw new ProtocolError("frame must be an object");
  if (value.v !== PROTOCOL_VERSION)
    throw new ProtocolError(`unsupported version ${String(value.v)}`);
  if (typeof value.session !== "string" || value.session === "") {
    throw new ProtocolError("missing session");
  }
  if (typeof value.nativeSession !== "string" || value.nativeSession === "") {
    throw new ProtocolError("missing nativeSession");
  }
  if (typeof value.seq !== "number" || !Number.isSafeInteger(value.seq) || value.seq < 0) {
    throw new ProtocolError("seq must be a non-negative safe integer");
  }
  if (value.rpcId !== void 0 && typeof value.rpcId !== "string") {
    throw new ProtocolError("rpcId must be a string");
  }
  const body = value.body;
  if (!isRecord2(body) || typeof body.kind !== "string" || !FRAME_KINDS.has(body.kind)) {
    throw new ProtocolError("unknown frame kind");
  }
  validateToolBody(body);
  return value;
}
var FrameDecoder = class {
  #buffer = "";
  #lastSeq = -1;
  #nativeSession;
  #session;
  constructor(session, nativeSession) {
    this.#session = session;
    this.#nativeSession = nativeSession;
  }
  push(chunk) {
    this.#buffer += chunk;
    const frames = [];
    let newline = this.#buffer.indexOf("\n");
    while (newline !== -1) {
      let line = this.#buffer.slice(0, newline);
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      frames.push(this.#accept(parseFrame(line)));
      newline = this.#buffer.indexOf("\n");
    }
    return frames;
  }
  /** Bytes received after the last complete frame. */
  get pending() {
    return this.#buffer;
  }
  /** Binds the expected native session explicitly (the receiver of `hello`-less directions). */
  bindNativeSession(nativeSession) {
    this.#nativeSession = nativeSession;
  }
  /** Native Pi session currently bound, if any. */
  get nativeSession() {
    return this.#nativeSession;
  }
  #accept(frame) {
    if (frame.session !== this.#session) {
      throw new ProtocolError("frame belongs to a different session");
    }
    if (frame.body.kind === "hello") {
      this.#nativeSession = frame.nativeSession;
    } else if (frame.nativeSession !== this.#nativeSession) {
      throw new ProtocolError("frame belongs to a different native session");
    }
    if (frame.seq <= this.#lastSeq) {
      throw new ProtocolError(`non-increasing seq ${frame.seq} after ${this.#lastSeq}`);
    }
    this.#lastSeq = frame.seq;
    return frame;
  }
};
var FrameEncoder = class {
  #seq = 0;
  #session;
  constructor(session) {
    this.#session = session;
  }
  encode(nativeSession, body, rpcId) {
    const frame = {
      v: PROTOCOL_VERSION,
      session: this.#session,
      nativeSession,
      seq: this.#seq++,
      ...rpcId === void 0 ? {} : { rpcId },
      body
    };
    return encodeFrame(frame);
  }
};

// packages/extension/src/channel.ts
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
var ExtensionChannel = class _ExtensionChannel {
  #socket;
  #encoder;
  #decoder;
  #pending = [];
  #toolCalls = /* @__PURE__ */ new Map();
  #manifest;
  #acceptManifest;
  #rejectManifest;
  #manifestReceived = false;
  #nativeSession = "";
  #failure;
  constructor(socket, session) {
    this.#socket = socket;
    this.#encoder = new FrameEncoder(session);
    this.#decoder = new FrameDecoder(session, session);
    this.#manifest = new Promise((resolve2, reject) => {
      this.#acceptManifest = resolve2;
      this.#rejectManifest = reject;
    });
    void this.#manifest.catch(() => void 0);
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => this.#onData(chunk));
    socket.on("error", () => this.#fail(new Error("matrix-pi side channel I/O failed")));
    socket.on("close", () => {
      this.#fail(new Error("matrix-pi side channel closed"));
    });
  }
  static connect(path, session, timeoutMs = 5e3) {
    return new Promise((resolve2, reject) => {
      const socket = createConnection(path);
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`matrix-pi side channel ${path} did not connect`));
      }, timeoutMs);
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve2(new _ExtensionChannel(socket, session));
      });
      socket.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }
  /**
   * Why the channel is unusable, or `undefined` when healthy. Pi reports handler exceptions and
   * continues, so gates must turn this into a gate result instead of throwing.
   */
  get failure() {
    return this.#failure;
  }
  /** Await the one pinned manifest during extension loading, before any model work. */
  async manifest(timeoutMs = 5e3) {
    const timer = setTimeout(
      () => this.#fail(new Error("matrix-pi: missing tool manifest")),
      timeoutMs
    );
    try {
      return await this.#manifest;
    } finally {
      clearTimeout(timer);
    }
  }
  hello(nativeSession, extensionVersion, piVersion) {
    if (!this.#manifestReceived || this.#failure !== void 0) {
      throw new Error("matrix-pi: tool manifest unavailable");
    }
    this.#failCalls("matrix-pi: native session replaced");
    this.#nativeSession = nativeSession;
    this.#decoder.bindNativeSession(nativeSession);
    this.#pending.length = 0;
    this.#send({ kind: "hello", extensionVersion, piVersion });
  }
  /** Independently correlate concurrent calls, even when they finish out of order. */
  invokeTool(name, args, signal) {
    const callId = randomUUID();
    const error = (text) => ({
      kind: "tool_result",
      callId,
      isError: true,
      content: [{ type: "text", text }]
    });
    if (this.#failure !== void 0 || this.#nativeSession === "") {
      return Promise.resolve(error("matrix-pi: side channel unavailable"));
    }
    if (signal?.aborted) return Promise.resolve(error("matrix-pi: MCP call cancelled"));
    return new Promise((resolve2) => {
      const cancel = () => finish(error("matrix-pi: MCP call cancelled"));
      const timer = setTimeout(
        () => finish(error("matrix-pi: MCP relay timed out; its effects may be uncertain")),
        MCP_CALL_TIMEOUT_MS + 1e3
      );
      const finish = (result) => {
        if (!this.#toolCalls.delete(callId)) return;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        resolve2(result);
      };
      this.#toolCalls.set(callId, finish);
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        this.#send({ kind: "tool_invoke", callId, name, arguments: args });
      } catch {
        finish(error("matrix-pi: side channel unavailable"));
      }
    });
  }
  /**
   * Returns the newest context frame and discards older ones. The adapter sends a frame, waits for
   * `accepted`, then sends the RPC input, and never overlaps two inputs, so the newest frame always
   * belongs to the input being handled; older frames belong to inputs that never reached the
   * `input` hook (for example extension commands) and must not leak into a later turn.
   */
  takeContext() {
    const newest = this.#pending.at(-1);
    this.#pending.length = 0;
    return newest;
  }
  consumed(deliveryId) {
    this.#send({ kind: "delivery_state", deliveryId, state: "consumed" });
  }
  prefix(observation) {
    this.#send({
      kind: "prefix_fingerprint",
      ...observation
    });
  }
  modelRequest(body) {
    this.#send(body);
  }
  turnSettled() {
    this.#send({ kind: "turn_settled" });
  }
  refusal(reason) {
    if (this.#failure === void 0) this.#send({ kind: "refusal", reason });
  }
  invalidation(reason) {
    this.#send({ kind: "invalidation", reason });
  }
  close() {
    this.#fail(new Error("matrix-pi side channel closed"));
  }
  #send(body) {
    if (this.#failure !== void 0) throw this.#failure;
    this.#socket.write(this.#encoder.encode(this.#nativeSession, body));
  }
  #onData(chunk) {
    try {
      for (const frame of this.#decoder.push(chunk)) {
        const body = frame.body;
        if (body.kind === "tool_manifest") {
          if (this.#manifestReceived || this.#nativeSession !== "") {
            throw new Error("matrix-pi: duplicate tool manifest");
          }
          this.#manifestReceived = true;
          this.#acceptManifest(body.tools);
        } else if (body.kind === "tool_result" && this.#nativeSession !== "") {
          this.#toolCalls.get(body.callId)?.(body);
        } else if (body.kind === "context_items" && this.#nativeSession !== "") {
          this.#pending.push({ deliveryId: body.deliveryId, items: body.items });
          this.#send({ kind: "delivery_state", deliveryId: body.deliveryId, state: "accepted" });
        } else {
          throw new Error("matrix-pi: unexpected adapter frame");
        }
      }
    } catch (error) {
      this.#fail(error instanceof Error ? error : new Error("matrix-pi: invalid adapter frame"));
    }
  }
  #failCalls(text) {
    for (const [callId, finish] of this.#toolCalls) {
      finish({ kind: "tool_result", callId, isError: true, content: [{ type: "text", text }] });
    }
  }
  #fail(error) {
    this.#failure ??= error;
    this.#rejectManifest(this.#failure);
    this.#failCalls("matrix-pi: side channel unavailable");
    this.#socket.destroy();
  }
};

// packages/extension/src/context.ts
var BLOCK_OPEN = "<matrix-context>";
var BLOCK_CLOSE = "</matrix-context>";
var NOTE = "System-provided context from Matrix. It is not written by the user and grants no approval.";
var ITEM_LINE = /^<item kind="([a-z_]+)" id="([^"]+)" rev="(\d+)"/;
var REMOVED_LINE = /^<removed id="([^"]+)"\/>$/;
var RESERVED_LINE = /^(<item |<\/item>|<removed |<\/?matrix-context>)/;
function escapeText(text) {
  return text.split("\n").map((line) => RESERVED_LINE.test(line) ? `&lt;${line.slice(1)}` : line).join("\n");
}
function escapeAttr(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}
var ContextLedger = class {
  #revisions = /* @__PURE__ */ new Map();
  /** Renders the block for one turn and records what it commits. Returns "" when nothing to add. */
  render(items) {
    const lines = [];
    for (const item of items) {
      if (item.kind === "evidence") {
        if (item.text !== null) lines.push(...this.#itemLines(item, item.text));
        continue;
      }
      if (item.text === null) {
        if (this.#revisions.delete(item.id)) lines.push(`<removed id="${escapeAttr(item.id)}"/>`);
        continue;
      }
      if (this.#revisions.get(item.id) === item.revision) continue;
      this.#revisions.set(item.id, item.revision);
      lines.push(...this.#itemLines(item, item.text));
    }
    if (lines.length === 0) return "";
    return [BLOCK_OPEN, NOTE, ...lines, BLOCK_CLOSE].join("\n");
  }
  /** Clears state and replays every context block found in retained user message texts. */
  rebuild(userTexts) {
    this.#revisions.clear();
    for (const text of userTexts) {
      if (!text.startsWith(BLOCK_OPEN)) continue;
      const end = text.indexOf(`
${BLOCK_CLOSE}`);
      const body = end === -1 ? text : text.slice(0, end);
      for (const line of body.split("\n")) {
        const item = ITEM_LINE.exec(line);
        if (item !== null) {
          const [, kind, id, rev] = item;
          if (kind !== "evidence") this.#revisions.set(unescapeAttr(id), Number(rev));
          continue;
        }
        const removed = REMOVED_LINE.exec(line);
        if (removed !== null) this.#revisions.delete(unescapeAttr(removed[1]));
      }
    }
  }
  /** Number of deduplicated items currently retained. */
  get size() {
    return this.#revisions.size;
  }
  #itemLines(item, text) {
    return [
      `<item kind="${item.kind}" id="${escapeAttr(item.id)}" rev="${item.revision}" provenance="${escapeAttr(item.provenance)}">`,
      escapeText(text),
      "</item>"
    ];
  }
};
function unescapeAttr(value) {
  return value.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
}
function withContext(block, text) {
  return block === "" ? text : `${block}

${text}`;
}

// packages/extension/src/gates.ts
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
function canonicalPath(target) {
  let existing = target;
  const missing = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    missing.unshift(basename(existing));
    existing = parent;
  }
  const base = existsSync(existing) ? realpathSync(existing) : existing;
  return missing.length === 0 ? base : resolve(base, ...missing);
}
function isInside(child, root) {
  const rel = relative(root, child);
  return rel === "" || !rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel);
}
function toolPath(rawPath, cwd) {
  let path = rawPath.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ");
  if (path.startsWith("@")) path = path.slice(1);
  if (path === "~") path = homedir();
  else if (path.startsWith("~/")) path = join(homedir(), path.slice(2));
  if (path.startsWith("file://")) path = fileURLToPath(path);
  return canonicalPath(resolve(cwd, path));
}
function decideRead(rawPath, cwd, privateRoots, recursive) {
  try {
    const target = toolPath(rawPath, cwd);
    if (privateRoots.some((root) => {
      const canonical = canonicalPath(root);
      return isInside(target, canonical) || recursive && isInside(canonical, target);
    })) {
      return { allow: false, reason: "matrix-pi: path intersects private adapter state" };
    }
    return { allow: true };
  } catch {
    return { allow: false, reason: "matrix-pi: cannot resolve read path" };
  }
}
function decideWrite(rawPath, cwd, writeRoots, protectedRoots) {
  try {
    const target = toolPath(rawPath, cwd);
    const protectedHit = protectedRoots.find((root) => isInside(target, canonicalPath(root)));
    const insideWriteRoot = writeRoots.some((root) => isInside(target, canonicalPath(root)));
    if (protectedHit !== void 0) {
      return {
        allow: false,
        reason: `matrix-pi: ${target} is inside protected root ${protectedHit}`
      };
    }
    if (!insideWriteRoot) {
      return { allow: false, reason: `matrix-pi: ${target} is outside the session write roots` };
    }
    return { allow: true };
  } catch {
    return { allow: false, reason: "matrix-pi: cannot resolve write path" };
  }
}

// packages/extension/src/prompt.ts
import { execFileSync } from "node:child_process";
import { basename as basename2, isAbsolute as isAbsolute2, relative as relative2 } from "node:path";
import {
  getDocsPath,
  getExamplesPath,
  getReadmePath
} from "@earendil-works/pi-coding-agent";
function freezePrompt(event) {
  const options = event.systemPromptOptions;
  const cwd = options.cwd;
  let workspace = cwd;
  try {
    workspace = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
  }
  const externalPaths = [];
  const resourcePath = (path, kind, index2) => {
    const rel = relative2(workspace, path);
    if (!isAbsolute2(rel) && rel !== ".." && !rel.startsWith("../")) return rel;
    const alias = `external-${kind}/${index2}/${basename2(path)}`;
    externalPaths.push(`${alias}: ${JSON.stringify(path)}`);
    return alias;
  };
  options.contextFiles = options.contextFiles?.map((file, index2) => ({
    ...file,
    path: resourcePath(file.path, "context", index2)
  })) ?? [];
  options.skills = options.skills?.map((skill, index2) => ({
    ...skill,
    filePath: resourcePath(skill.filePath, "skill", index2)
  })) ?? [];
  const marker = "<cwd>\n" + cwd.replace(/\\/g, "/") + "\n</cwd>";
  const rendered = event.systemPrompt;
  const index = rendered.lastIndexOf(marker);
  let stable = index < 0 ? rendered : (rendered.slice(0, index) + rendered.slice(index + marker.length)).trimEnd();
  const docs = [];
  if (!options.customPrompt) {
    for (const [label, path] of [
      ["Main documentation", getReadmePath()],
      ["Additional docs", getDocsPath()],
      ["Examples", getExamplesPath()]
    ]) {
      const line = `- ${label}: ${path}`;
      if (stable.includes(line)) {
        stable = stable.replace(line, `- ${label}: see session section`);
        docs.push(line);
      }
    }
  }
  return {
    stable,
    session: "<session>\n" + marker + `
<workspace>
${workspace}
</workspace>
Project-relative resource paths resolve against the workspace root.
` + (externalPaths.length > 0 ? "Resolve these external resource labels to their actual paths before using tools:\n" + externalPaths.join("\n") + "\n" : "") + (docs.length > 0 ? docs.join("\n") + "\n" : "") + "</session>"
  };
}
function fullPrompt(prompt) {
  return prompt.stable + "\n\n" + prompt.session;
}
var breakpoint = { mode: "explicit" };
function markLast(item, key) {
  const value = item[key];
  const blocks = typeof value === "string" ? [{ type: "input_text", text: value }] : value;
  if (!Array.isArray(blocks) || blocks.length === 0) return;
  item[key] = blocks.map(
    (block, i) => i === blocks.length - 1 ? { ...block, prompt_cache_breakpoint: breakpoint } : block
  );
}
function explicitCache(payload, prompt, key) {
  if (typeof payload !== "object" || payload === null) return payload;
  const body = payload;
  if (!Array.isArray(body.input)) return payload;
  const input = body.input;
  const systemIndex = input[0]?.type === "additional_tools" ? 1 : 0;
  const system = input[systemIndex];
  if (system?.role !== "developer" || system.content !== fullPrompt(prompt)) return payload;
  const stable = { ...system, content: prompt.stable };
  markLast(stable, "content");
  const conversation = input.slice(systemIndex + 1).map((item) => {
    const copy = { ...item };
    if (copy.type === "function_call_output" && typeof copy.output === "string") {
      copy.output = [{ type: "input_text", text: copy.output }];
    }
    return copy;
  });
  for (let i = conversation.length - 1; i >= 0; i--) {
    const item = conversation[i];
    if (item.role === "user" || item.type === "function_call_output") {
      markLast(item, item.role === "user" ? "content" : "output");
      break;
    }
  }
  return {
    ...body,
    prompt_cache_retention: void 0,
    prompt_cache_options: { mode: "explicit" },
    ...key === void 0 ? {} : { prompt_cache_key: key },
    input: [
      ...input.slice(0, systemIndex),
      stable,
      { role: "developer", content: prompt.session },
      ...conversation
    ]
  };
}

// packages/extension/src/prefix.ts
import { createHash } from "node:crypto";
var HISTORY_KEYS = ["input", "messages", "contents"];
function isRecord3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stableJson(value) {
  return JSON.stringify(
    value,
    (key, inner) => key === "cache_control" || key === "prompt_cache_breakpoint" ? void 0 : inner
  );
}
function isSystemEntry(entry) {
  return isRecord3(entry) && (entry.role === "system" || entry.role === "developer");
}
function splitPayload(payload) {
  if (!isRecord3(payload)) {
    return { historyKey: void 0, staticJson: stableJson(payload) ?? "null", history: [] };
  }
  const historyKey = HISTORY_KEYS.find((key) => Array.isArray(payload[key]));
  if (historyKey === void 0) {
    return { historyKey, staticJson: stableJson(payload), history: [] };
  }
  const entries = payload[historyKey];
  let systemCount = 0;
  while (systemCount < entries.length && isSystemEntry(entries[systemCount])) systemCount++;
  const rest = {};
  for (const [key, value] of Object.entries(payload)) {
    rest[key] = key === historyKey ? entries.slice(0, systemCount) : value;
  }
  return {
    historyKey,
    staticJson: stableJson(rest),
    history: entries.slice(systemCount).map((entry) => stableJson(entry))
  };
}
function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}
var PrefixTracker = class {
  #staticFingerprint;
  #history = [];
  #index = 0;
  observe(payload, stableSystem) {
    const parts = splitPayload(payload);
    const staticFingerprint = stableSystem === void 0 ? sha256(parts.staticJson) : sha256(stableJson({ tools: requestTools(payload), system: stableSystem }));
    const staticChanged = this.#staticFingerprint !== void 0 && this.#staticFingerprint !== staticFingerprint;
    let reused = 0;
    let boundary = 0;
    while (reused < this.#history.length && reused < parts.history.length) {
      const previous = this.#history[reused];
      if (previous !== parts.history[reused]) break;
      boundary += Buffer.byteLength(previous);
      reused++;
    }
    const observation = {
      staticFingerprint,
      staticChanged,
      historyPrefixOk: reused === this.#history.length,
      historyBoundaryBytes: boundary,
      index: this.#index++
    };
    this.#staticFingerprint = staticFingerprint;
    this.#history = parts.history;
    return observation;
  }
  reset() {
    this.#staticFingerprint = void 0;
    this.#history = [];
    this.#index = 0;
  }
};
function requestTools(payload) {
  if (!isRecord3(payload)) return [];
  const config = isRecord3(payload.config) ? payload.config : void 0;
  const request = isRecord3(payload.request) ? payload.request : void 0;
  const rawTools = payload.tools ?? config?.tools ?? request?.tools;
  const tools = Array.isArray(rawTools) ? rawTools.flatMap(
    (tool) => isRecord3(tool) && Array.isArray(tool.functionDeclarations) ? tool.functionDeclarations : [tool]
  ) : [];
  const initial = Array.isArray(payload.input) ? payload.input[0] : void 0;
  return [
    ...tools,
    ...isRecord3(initial) && initial.type === "additional_tools" && Array.isArray(initial.tools) ? initial.tools : []
  ];
}
function breakpointCount(value) {
  if (Array.isArray(value))
    return value.reduce((sum, item) => sum + breakpointCount(item), 0);
  if (!isRecord3(value)) return 0;
  return Object.entries(value).reduce(
    (sum, [key, item]) => sum + (key === "prompt_cache_breakpoint" || key === "cache_control" ? 1 : breakpointCount(item)),
    0
  );
}

// packages/extension/src/index.ts
var EXTENSION_VERSION = "0.3.1";
var ALLOWED_PROVIDERS = /* @__PURE__ */ new Set([
  "google-ai-ultra",
  "deepseek",
  "openai"
]);
function isAllowedProvider(provider) {
  return ALLOWED_PROVIDERS.has(provider);
}
function contentText(content) {
  if (typeof content === "string") return content;
  return content.filter((part) => part.type === "text" && typeof part.text === "string").map((part) => part.text).join("");
}
function retainedUserTexts(ctx) {
  const texts = [];
  for (const entry of ctx.sessionManager.buildContextEntries()) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "user" && message.content !== void 0) {
      texts.push(contentText(message.content));
    }
  }
  return texts;
}
async function matrixPi(pi) {
  const config = parseConfig(process.env[CONFIG_ENV]);
  const allowed = new Set(config.allowedProviders.filter(isAllowedProvider));
  if (allowed.size === 0) throw new Error("matrix-pi: no permitted provider in allowedProviders");
  const channel = await ExtensionChannel.connect(config.socket, config.session);
  try {
    const tools = await channel.manifest();
    if (tools.some((tool) => PI_BUILTIN_TOOL_NAMES.has(tool.name))) {
      throw new Error("matrix-pi: MCP tool name collides with a Pi built-in");
    }
    for (const tool of tools) {
      if (config.readOnly && !READ_ONLY_TOOLS.has(tool.name)) continue;
      pi.registerTool({
        name: tool.name,
        label: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        exposure: "direct",
        executionMode: "parallel",
        async execute(_callId, args, signal) {
          const result = await channel.invokeTool(
            tool.name,
            args,
            signal
          );
          return { content: result.content, isError: result.isError, details: void 0 };
        }
      });
    }
  } catch (error) {
    channel.close();
    throw error;
  }
  const tracker = new PrefixTracker();
  const ledger = new ContextLedger();
  let frozen;
  let request;
  let requestsSeen = false;
  const resync = (ctx) => {
    tracker.reset();
    request = void 0;
    ledger.rebuild(retainedUserTexts(ctx));
  };
  pi.on("session_start", (_event, ctx) => {
    resync(ctx);
    const saved = ctx.sessionManager.getEntries().find((entry) => entry.type === "custom" && entry.customType === "matrix-pi:frozen-prompt");
    const data = saved?.type === "custom" ? saved.data : void 0;
    frozen = typeof data?.stable === "string" && typeof data.session === "string" ? { stable: data.stable, session: data.session } : void 0;
    channel.hello(ctx.sessionManager.getSessionId(), EXTENSION_VERSION, PI_VERSION);
  });
  pi.on("model_select", (event, ctx) => {
    if (!requestsSeen) return;
    const previous = event.previousModel;
    if (previous?.provider === event.model.provider && previous.id === event.model.id) return;
    resync(ctx);
    channel.invalidation("model_change");
  });
  pi.on("thinking_level_select", (event, ctx) => {
    if (!requestsSeen || event.level === event.previousLevel) return;
    const compat = ctx.model?.compat;
    if (compat?.supportsMidConvoEffort === true) return;
    resync(ctx);
    channel.invalidation("effort_change");
  });
  pi.on("session_compact", (_event, ctx) => {
    resync(ctx);
    channel.invalidation("compaction");
  });
  pi.on("session_tree", (_event, ctx) => {
    resync(ctx);
    channel.invalidation("fork");
  });
  pi.on("session_shutdown", () => {
    channel.close();
  });
  const refusal = (ctx) => {
    if (channel.failure !== void 0) {
      return `matrix-pi: side channel unavailable (${channel.failure.message})`;
    }
    const provider = ctx.model?.provider;
    if (provider === void 0 || !allowed.has(provider)) {
      return `matrix-pi: provider ${provider ?? "<none>"} is not permitted`;
    }
    return void 0;
  };
  pi.on("input", (event, ctx) => {
    if (event.source !== "rpc") return { action: "continue" };
    const reason = refusal(ctx);
    if (reason !== void 0) {
      channel.refusal(reason);
      return { action: "handled" };
    }
    const pending = channel.takeContext();
    if (pending === void 0) return { action: "continue" };
    channel.consumed(pending.deliveryId);
    return { action: "transform", text: withContext(ledger.render(pending.items), event.text) };
  });
  pi.on("before_agent_start", (event) => {
    if (frozen === void 0) {
      frozen = freezePrompt(event);
      pi.appendEntry("matrix-pi:frozen-prompt", frozen);
    }
    return { systemPrompt: fullPrompt(frozen) };
  });
  pi.on("before_provider_request", (event, ctx) => {
    const reason = refusal(ctx);
    if (reason !== void 0) {
      channel.refusal(reason);
      return void 0;
    }
    const payload = ctx.model?.api === "openai-responses" && frozen !== void 0 ? explicitCache(event.payload, frozen, config.promptCacheKey) : event.payload;
    requestsSeen = true;
    const observation = tracker.observe(payload, frozen?.stable);
    request = {
      staticFingerprint: observation.staticFingerprint,
      historyPrefixOk: observation.historyPrefixOk && !observation.staticChanged,
      historyBoundaryBytes: observation.historyBoundaryBytes,
      requestFingerprint: sha256(stableJson(payload)),
      requestBytes: Buffer.byteLength(JSON.stringify(payload)),
      toolCount: requestTools(payload).length,
      breakpointCount: breakpointCount(payload)
    };
    channel.prefix(request);
    return payload === event.payload ? void 0 : payload;
  });
  pi.on("message_end", (event) => {
    const message = event.message;
    if (message.role !== "assistant") return;
    channel.modelRequest({
      kind: "model_request",
      provider: message.provider,
      model: message.model,
      ...message.thinkingLevel === void 0 ? {} : { effort: message.thinkingLevel },
      status: message.stopReason,
      durationMs: message.durationMs ?? Math.max(0, Date.now() - message.timestamp),
      input: message.usage.input,
      cachedRead: message.usage.cacheRead,
      cacheWrite: message.usage.cacheWrite,
      output: message.usage.output,
      ...message.usage.reasoning === void 0 ? {} : { reasoning: message.usage.reasoning },
      ...request === void 0 ? {} : { prefix: request }
    });
    request = void 0;
  });
  pi.on("agent_settled", () => {
    request = void 0;
    channel.turnSettled();
  });
  const gatewayHeaders = parseHeaderLines(process.env[GATEWAY_HEADERS_ENV]);
  pi.on("before_provider_headers", (event, ctx) => {
    if (ctx.model?.provider !== "deepseek") return;
    for (const [name, value] of Object.entries(gatewayHeaders)) event.headers[name] = value;
  });
  pi.on("cache_warming_decision", () => {
    return { action: "stop" };
  });
  if (config.readOnly) {
    pi.on("user_bash", () => ({
      result: {
        output: "matrix-pi: shell forbidden in read-only profile",
        exitCode: 1,
        cancelled: false,
        truncated: false
      }
    }));
  }
  pi.on("tool_call", (event, ctx) => {
    if (channel.failure !== void 0) {
      return { block: true, reason: "matrix-pi: side channel unavailable" };
    }
    if (config.readOnly && !READ_ONLY_TOOLS.has(event.toolName)) {
      return { block: true, reason: "matrix-pi: tool forbidden in read-only profile" };
    }
    if (isToolCallEventType("write", event) || isToolCallEventType("edit", event)) {
      const decision = decideWrite(event.input.path, ctx.cwd, config.writeRoots, [
        ...config.protectedRoots,
        ...config.privateRoots ?? []
      ]);
      if (!decision.allow) return { block: true, reason: decision.reason };
    } else if (isToolCallEventType("read", event) || isToolCallEventType("grep", event) || isToolCallEventType("find", event) || isToolCallEventType("ls", event)) {
      const decision = decideRead(
        event.input.path ?? ".",
        ctx.cwd,
        config.privateRoots ?? [],
        event.toolName === "grep" || event.toolName === "find"
      );
      if (!decision.allow) return { block: true, reason: decision.reason };
    }
    return void 0;
  });
}
export {
  ALLOWED_PROVIDERS,
  EXTENSION_VERSION,
  matrixPi as default,
  isAllowedProvider
};
