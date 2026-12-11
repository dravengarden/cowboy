// Vendored from dravengarden/matrix-pi@36c4be0 (just bundle): packages/acp-adapter/src/main.ts.
// Do not edit here; change matrix-pi and re-vendor.

// packages/acp-adapter/src/main.ts
import { Readable, Writable } from "node:stream";
import { ndJsonStream } from "@agentclientprotocol/sdk";

// packages/acp-adapter/src/agent.ts
import {
  agent,
  PROTOCOL_VERSION as PROTOCOL_VERSION2
} from "@agentclientprotocol/sdk";

// packages/acp-adapter/src/catalog.ts
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
var DEEPSEEK_THINKING_FLASH = ["low", "high", "max"];
var DEEPSEEK_THINKING_PRO = ["high", "max"];
var OPENAI_THINKING = ["low", "medium", "high", "xhigh", "max"];
var CATALOG = [
  {
    value: "deepseek/deepseek-flash",
    name: "DeepSeek V4.1 Flash",
    thinking: DEEPSEEK_THINKING_FLASH
  },
  { value: "deepseek/deepseek-v4-pro", name: "DeepSeek V4 Pro", thinking: DEEPSEEK_THINKING_PRO },
  { value: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol", thinking: OPENAI_THINKING },
  { value: "openai/gpt-6.2-astra", name: "GPT-6.2 Astra", thinking: OPENAI_THINKING },
  { value: "openai/gpt-6-luna", name: "GPT-6 Luna", thinking: OPENAI_THINKING },
  {
    value: "google-ai-ultra/gemini-4-neon",
    name: "Gemini 4 Neon",
    thinking: ["low", "medium", "high", "xhigh"]
  },
  {
    value: "google-ai-ultra/gemini-4-carbon",
    name: "Gemini 4 Carbon",
    thinking: ["low", "medium", "high"]
  },
  {
    value: "google-ai-ultra/gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    thinking: ["low", "medium", "high"]
  },
  {
    value: "google-ai-ultra/gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash-Lite",
    thinking: ["minimal", "low", "medium", "high"]
  }
];
function catalogFor(allowedProviders) {
  return CATALOG.filter((model) => allowedProviders.includes(model.value.split("/")[0] ?? ""));
}
var GATEWAY_KEY = "cowboy-local-credential-boundary";
var ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
function deepseekGatewayModels(baseUrl) {
  const model = (id, name, thinking) => ({
    id,
    name,
    api: "anthropic-messages",
    baseUrl,
    reasoning: true,
    thinkingLevelMap: thinking,
    input: ["text"],
    contextWindow: 1e6,
    maxTokens: 384e3,
    cost: ZERO_COST
  });
  return {
    providers: {
      deepseek: {
        baseUrl,
        apiKey: GATEWAY_KEY,
        api: "anthropic-messages",
        models: [
          model("deepseek-flash", "DeepSeek V4.1 Flash", {
            minimal: null,
            low: "low",
            medium: null,
            high: "high",
            max: "max"
          }),
          model("deepseek-v4-pro", "DeepSeek V4 Pro", {
            minimal: null,
            low: null,
            medium: null,
            high: "high",
            max: "max"
          })
        ]
      }
    }
  };
}
function agentModels(inputs) {
  const providers = {};
  if (inputs.deepseekBaseUrl !== void 0) {
    Object.assign(
      providers,
      deepseekGatewayModels(inputs.deepseekBaseUrl).providers
    );
  }
  if (inputs.openai !== void 0) {
    providers.openai = {
      apiKey: literalKey(inputs.openai.apiKey),
      ...inputs.openai.baseUrl === void 0 ? {} : { baseUrl: inputs.openai.baseUrl }
    };
  }
  return Object.keys(providers).length === 0 ? void 0 : { providers };
}
function literalKey(key) {
  return key.replaceAll("$", "$$$$").replace(/^!/, "$$!");
}
function prepareAgentDir(agentDir, inputs) {
  const models = agentModels(inputs);
  if (models === void 0) return;
  mkdirSync(agentDir, { recursive: true, mode: 448 });
  chmodSync(agentDir, 448);
  const path = join(agentDir, "models.json");
  writeFileSync(path, `${JSON.stringify(models, null, 2)}
`, { mode: 384 });
  chmodSync(path, 384);
}

// packages/acp-adapter/src/session.ts
import { randomUUID } from "node:crypto";
import { mkdirSync as mkdirSync2, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname as dirname2, join as join2 } from "node:path";
import {
  RequestError
} from "@agentclientprotocol/sdk";
import { RpcClient } from "@earendil-works/pi-coding-agent";

// packages/protocol/src/config.ts
var CONFIG_ENV = "MATRIX_PI_CONFIG";
function serializeConfig(config) {
  return JSON.stringify(config);
}

// packages/protocol/src/index.ts
var PROTOCOL_VERSION = 1;
var FRAME_KINDS = /* @__PURE__ */ new Set([
  "hello",
  "context_items",
  "delivery_state",
  "prefix_fingerprint",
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
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseFrame(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    throw new ProtocolError("frame is not valid JSON");
  }
  if (!isRecord(value)) throw new ProtocolError("frame must be an object");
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
  if (!isRecord(body) || typeof body.kind !== "string" || !FRAME_KINDS.has(body.kind)) {
    throw new ProtocolError("unknown frame kind");
  }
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

// packages/acp-adapter/src/events.ts
import { isAbsolute, resolve } from "node:path";
var TOOL_KINDS = {
  read: "read",
  edit: "edit",
  write: "edit",
  bash: "execute",
  grep: "search",
  find: "search",
  ls: "search"
};
function toolKind(toolName) {
  return TOOL_KINDS[toolName] ?? "other";
}
function record(value) {
  return typeof value === "object" && value !== null ? value : {};
}
function resultText(result) {
  const content = record(result).content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => record(part)).filter((part) => part.type === "text" && typeof part.text === "string").map((part) => part.text).join("");
}
function textContent(text) {
  return text === "" ? [] : [{ type: "content", content: { type: "text", text } }];
}
function locations(args, cwd) {
  const path = record(args).path;
  if (typeof path !== "string" || path === "") return [];
  return [{ path: isAbsolute(path) ? path : resolve(cwd, path) }];
}
function mapEvent(event, cwd) {
  switch (event.type) {
    case "message_update": {
      const update = event.assistantMessageEvent;
      if (update.type === "text_delta") {
        return [
          { sessionUpdate: "agent_message_chunk", content: { type: "text", text: update.delta } }
        ];
      }
      if (update.type === "thinking_delta") {
        return [
          { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: update.delta } }
        ];
      }
      return [];
    }
    case "tool_execution_start":
      return [
        {
          sessionUpdate: "tool_call",
          toolCallId: event.toolCallId,
          title: event.toolName,
          kind: toolKind(event.toolName),
          status: "in_progress",
          rawInput: event.args,
          locations: locations(event.args, cwd)
        }
      ];
    case "tool_execution_update":
      return [
        {
          sessionUpdate: "tool_call_update",
          toolCallId: event.toolCallId,
          status: "in_progress",
          content: textContent(resultText(event.partialResult))
        }
      ];
    case "tool_execution_end":
      return [
        {
          sessionUpdate: "tool_call_update",
          toolCallId: event.toolCallId,
          status: event.isError ? "failed" : "completed",
          content: textContent(resultText(event.result)),
          rawOutput: event.result
        }
      ];
    default:
      return [];
  }
}
var TurnUsage = class {
  #rows = /* @__PURE__ */ new Map();
  #cacheWrite = 0;
  #observed = false;
  /** Records the final usage of one assistant message (`message_end`). */
  add(model, usage) {
    const u = record(usage);
    const num = (key) => typeof u[key] === "number" ? u[key] : 0;
    const cached = num("cacheRead");
    const write = num("cacheWrite");
    const input = num("input") + cached + write;
    this.#cacheWrite += write;
    this.#observed = true;
    const output = num("output");
    const row = this.#rows.get(model) ?? {
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0
    };
    row.inputTokens += input;
    row.outputTokens += output;
    row.cachedInputTokens += cached;
    row.totalTokens += input + output;
    this.#rows.set(model, row);
  }
  /**
   * Inclusive input (fresh + cache read + cache write), so Matrix can reconcile the counts. `undefined`
   * when no assistant message reported usage.
   */
  acpUsage() {
    if (!this.#observed) return void 0;
    let input = 0;
    let output = 0;
    let cached = 0;
    for (const row of this.#rows.values()) {
      input += row.inputTokens;
      output += row.outputTokens;
      cached += row.cachedInputTokens;
    }
    return {
      totalTokens: input + output,
      inputTokens: input,
      outputTokens: output,
      cachedReadTokens: cached,
      cachedWriteTokens: this.#cacheWrite
    };
  }
  meta() {
    return {
      quota: {
        model_usage: [...this.#rows].map(([model, token_count]) => ({ model, token_count }))
      }
    };
  }
};

// packages/acp-adapter/src/recall.ts
import { createHash } from "node:crypto";
var HEADER_PREFIX = "Zion memory is fallible";
var ENTRY = /^\[(mem-[0-9a-z]{8})@(\d+)\]\s?(.*)$/;
var STILL_RELEVANT = /^Still relevant, recalled earlier/;
var EVIDENCE = /^Current user evidence for memory_put:/;
var TOOLS_NOTE = /^Memory tools are the /;
function hashId(text) {
  return `notice-${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
}
function parseRecallBlock(text) {
  if (!text.trimStart().startsWith(HEADER_PREFIX)) return { items: [], recognized: false };
  const items = [];
  const lines = text.split("\n");
  let current;
  let stillRelevant = false;
  const seen = /* @__PURE__ */ new Set();
  const loose = [];
  const flush = () => {
    if (current === void 0) return;
    const body = current.lines.join("\n").trim();
    items.push({
      kind: "recall",
      id: current.id,
      revision: current.revision,
      provenance: "zion",
      text: body
    });
    current = void 0;
  };
  for (const line of lines) {
    if (line.startsWith(HEADER_PREFIX)) {
      items.push({
        kind: "notice",
        id: "zion-header",
        revision: 1,
        provenance: "zion",
        text: line.trim()
      });
      continue;
    }
    if (STILL_RELEVANT.test(line)) {
      flush();
      stillRelevant = true;
      continue;
    }
    if (EVIDENCE.test(line)) {
      flush();
      items.push({
        kind: "evidence",
        id: "zion-evidence",
        revision: 1,
        provenance: "zion",
        text: line.trim()
      });
      continue;
    }
    if (TOOLS_NOTE.test(line)) {
      flush();
      items.push({
        kind: "notice",
        id: "zion-tools",
        revision: 1,
        provenance: "zion",
        text: line.trim()
      });
      continue;
    }
    const entry = ENTRY.exec(line);
    if (entry !== null) {
      flush();
      const [, id, rev] = entry;
      const key = `${id}@${rev}`;
      if (stillRelevant && seen.has(key)) continue;
      seen.add(key);
      current = { id, revision: Number(rev), lines: [line] };
      if (stillRelevant) flush();
      continue;
    }
    if (current !== void 0) current.lines.push(line);
    else if (line.trim() !== "") loose.push(line);
  }
  flush();
  if (loose.length > 0) {
    const notice = loose.join("\n");
    items.push({
      kind: "notice",
      id: hashId(notice),
      revision: 1,
      provenance: "zion",
      text: notice
    });
  }
  return { items, recognized: true };
}

// packages/acp-adapter/src/side-channel.ts
import { rmSync } from "node:fs";
import { basename, dirname } from "node:path";
import { createServer } from "node:net";
var SideChannelServer = class _SideChannelServer {
  #server;
  #path;
  #decoder;
  #encoder;
  #listeners = /* @__PURE__ */ new Set();
  #frames = [];
  #socket;
  #failure;
  constructor(server, path, session) {
    this.#server = server;
    this.#path = path;
    this.#decoder = new FrameDecoder(session);
    this.#encoder = new FrameEncoder(session);
    server.on("connection", (socket) => this.#accept(socket));
  }
  static async listen(path, session) {
    rmSync(path, { force: true });
    const server = createServer();
    const channel = new _SideChannelServer(server, path, session);
    await new Promise((resolve2, reject) => {
      server.once("error", reject);
      server.listen(path, () => resolve2());
    });
    return channel;
  }
  get failure() {
    return this.#failure;
  }
  get nativeSession() {
    return this.#decoder.nativeSession;
  }
  /** Calls `listener` for every future frame; returns an unsubscribe function. */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  /** Resolves with the first frame (past or future) matching `predicate`. */
  waitFor(predicate, timeoutMs, what) {
    const seen = this.#frames.find(predicate);
    if (seen !== void 0) return Promise.resolve(seen);
    return new Promise((resolve2, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(this.#failure ?? new Error(`matrix-pi: timed out waiting for ${what}`));
      }, timeoutMs);
      const unsubscribe = this.subscribe((frame) => {
        if (!predicate(frame)) return;
        clearTimeout(timer);
        unsubscribe();
        resolve2(frame);
      });
    });
  }
  sendContext(deliveryId, items) {
    const native = this.#decoder.nativeSession;
    if (this.#socket === void 0 || native === void 0 || this.#failure !== void 0) {
      throw this.#failure ?? new Error("matrix-pi: extension is not connected");
    }
    this.#socket.write(this.#encoder.encode(native, { kind: "context_items", deliveryId, items }));
  }
  close() {
    this.#socket?.destroy();
    this.#server.close();
    rmSync(this.#path, { force: true });
    const parent = dirname(this.#path);
    if (basename(parent).startsWith("mpi-")) rmSync(parent, { recursive: true, force: true });
  }
  #accept(socket) {
    if (this.#socket !== void 0) {
      this.#fail(new Error("matrix-pi: unexpected second side-channel connection"));
      socket.destroy();
      return;
    }
    this.#socket = socket;
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      try {
        for (const frame of this.#decoder.push(chunk)) {
          this.#frames.push(frame);
          if (this.#frames.length > 256) this.#frames.shift();
          for (const listener of this.#listeners) listener(frame);
        }
      } catch (error) {
        this.#fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
    socket.on("close", () => this.#fail(new Error("matrix-pi: side channel closed")));
  }
  #fail(error) {
    this.#failure ??= error;
    this.#socket?.destroy();
  }
};

// packages/acp-adapter/src/session.ts
var HELLO_TIMEOUT_MS = 15e3;
var ACCEPT_TIMEOUT_MS = 5e3;
var REFUSAL_GRACE_MS = 2e3;
var MAX_SOCKET_PATH = 100;
function sideChannelPath(base = tmpdir()) {
  for (const root of [base, "/tmp"]) {
    const candidate = join2(root, "mpi-XXXXXX", "s.sock");
    if (Buffer.byteLength(candidate) > MAX_SOCKET_PATH) continue;
    return join2(mkdtempSync(join2(root, "mpi-")), "s.sock");
  }
  throw new Error("matrix-pi: no directory short enough for the side-channel socket");
}
function prepareInput(blocks) {
  const texts = [];
  const images = [];
  let items = [];
  blocks.forEach((block, index) => {
    if (block.type === "text") {
      if (index === 0) {
        const parsed = parseRecallBlock(block.text);
        if (parsed.recognized) {
          items = parsed.items;
          return;
        }
      }
      texts.push(block.text);
    } else if (block.type === "image") {
      images.push({ type: "image", data: block.data, mimeType: block.mimeType });
    } else if (block.type === "resource_link") {
      texts.push(`@${block.uri}`);
    } else if (block.type === "resource" && "text" in block.resource) {
      texts.push(block.resource.text);
    }
  });
  return { text: texts.join("\n"), images, items };
}
var PiSession = class _PiSession {
  cwd;
  #client;
  #channel;
  #catalog;
  #turn;
  #nativeSessionId = "";
  #model = "";
  #effort = "";
  /** The model freezes once the native session has history (invariant 9). */
  #frozen = false;
  /**
   * Whether the current model takes a reasoning-effort change mid-conversation without breaking
   * the cached prefix (Pi's `compat.supportsMidConvoEffort`, e.g. OpenAI GPT-6.x). Only then may
   * the effort change after the session has history.
   */
  #midConversationEffort = false;
  constructor(cwd, client, channel, catalog) {
    this.cwd = cwd;
    this.#client = client;
    this.#channel = channel;
    this.#catalog = catalog;
    client.onEvent((event) => this.#onEvent(event));
    channel.subscribe((frame) => this.#onFrame(frame));
  }
  /** Starts Pi for a new session, or for `resumeId` when restoring one. Fails closed. */
  static async start(settings2, cwd, resumeId) {
    const launchId = randomUUID();
    const sessionsDir = join2(settings2.stateDir, "sessions");
    mkdirSync2(sessionsDir, { recursive: true, mode: 448 });
    const socket = sideChannelPath();
    const channel = await SideChannelServer.listen(socket, launchId);
    const [provider, ...modelParts] = settings2.model.split("/");
    const args = [
      "--session-dir",
      sessionsDir,
      "--no-extensions",
      "--extension",
      settings2.extension,
      "--no-mcp",
      "--offline",
      ...settings2.agentDir === void 0 ? [] : ["--agent-dir", settings2.agentDir],
      ...resumeId === void 0 ? [] : ["--session", resumeId]
    ];
    const client = new RpcClient({
      cliPath: settings2.piCli,
      cwd,
      // A restored session keeps the model recorded in its history; passing the default model
      // here would silently switch it and invalidate the cached prefix.
      ...resumeId !== void 0 || provider === void 0 || modelParts.length === 0 ? {} : { provider, model: modelParts.join("/") },
      env: {
        ...settings2.env,
        // RpcClient spawns `node` by name; Matrix runtimes start this adapter by absolute path
        // without Node on PATH, so expose the running interpreter first.
        PATH: [dirname2(process.execPath), process.env.PATH ?? ""].filter(Boolean).join(delimiter),
        PI_OFFLINE: "1",
        [CONFIG_ENV]: serializeConfig({
          v: 1,
          session: launchId,
          socket,
          allowedProviders: settings2.allowedProviders,
          writeRoots: [cwd],
          // The private agent dir holds credentials; file-writing tools never modify it.
          protectedRoots: settings2.agentDir === void 0 ? settings2.protectedRoots : [...settings2.protectedRoots, settings2.agentDir]
        })
      },
      args
    });
    const session = new _PiSession(cwd, client, channel, catalogFor(settings2.allowedProviders));
    try {
      await client.start();
      await channel.waitFor((f) => f.body.kind === "hello", HELLO_TIMEOUT_MS, "extension hello");
      const state = await client.getState();
      if (resumeId !== void 0 && state.sessionId !== resumeId) {
        throw new Error(`matrix-pi: restored session ${state.sessionId}, expected ${resumeId}`);
      }
      session.#nativeSessionId = state.sessionId;
      session.#frozen = state.messageCount > 0;
      session.#readState(state);
    } catch (error) {
      await session.close();
      throw error;
    }
    return session;
  }
  /** Pi's native session id, used as the ACP session id so load/resume can find it. */
  get id() {
    return this.#nativeSessionId;
  }
  get busy() {
    return this.#turn !== void 0;
  }
  /**
   * ACP config options: model and reasoning effort. Once the session has history the model is
   * fixed and only its current value is offered; the effort stays selectable only when the model
   * changes it without breaking the cached prefix (chg-ty9hns, amending invariant 9).
   */
  configOptions() {
    const model = this.#catalog.find((entry) => entry.value === this.#model);
    const models = this.#frozen ? this.#catalog.filter((entry) => entry.value === this.#model) : this.#catalog;
    const efforts = this.#frozen && !this.#midConversationEffort ? [this.#effort] : model?.thinking ?? [this.#effort];
    return [
      {
        type: "select",
        id: "model",
        name: "Model",
        category: "model",
        currentValue: this.#model,
        options: (models.length > 0 ? models : [{ value: this.#model, name: this.#model }]).map(
          (entry) => ({ value: entry.value, name: entry.name })
        )
      },
      {
        type: "select",
        id: "reasoning_effort",
        name: "Reasoning effort",
        category: "thought_level",
        currentValue: this.#effort,
        options: efforts.map((level) => ({
          value: level,
          name: level
        }))
      }
    ];
  }
  /**
   * Applies a config option. After the first prompt the model is refused; the effort is accepted
   * only when the model changes it without breaking the cached prefix.
   */
  async configure(configId, value) {
    const current = configId === "model" ? this.#model : configId === "reasoning_effort" ? this.#effort : void 0;
    if (current === void 0) throw new Error(`matrix-pi: unknown config option ${configId}`);
    if (value === current) return this.configOptions();
    const effortChangeKeepsCache = configId === "reasoning_effort" && this.#midConversationEffort;
    const label = configId === "model" ? "model" : "reasoning effort";
    if (this.#turn !== void 0) {
      throw RequestError.invalidParams(
        { configId, current, requested: value },
        `The ${label} cannot change while a turn is running; try again when it ends.`
      );
    }
    if (this.#frozen && !effortChangeKeepsCache) {
      throw RequestError.invalidParams(
        { configId, current, requested: value },
        `The ${label} of this session is fixed at ${current} once it has history. Start a new session to use ${value}.`
      );
    }
    if (configId === "model") {
      if (!this.#catalog.some((entry) => entry.value === value)) {
        throw new Error(`matrix-pi: model ${value} is not available`);
      }
      const [provider, ...id] = value.split("/");
      await this.#client.setModel(provider ?? "", id.join("/"));
    } else {
      const model = this.#catalog.find((entry) => entry.value === this.#model);
      if (model !== void 0 && !model.thinking.includes(value)) {
        throw new Error(`matrix-pi: ${this.#model} does not support reasoning effort ${value}`);
      }
      await this.#client.setThinkingLevel(value);
    }
    this.#readState(await this.#client.getState());
    return this.configOptions();
  }
  /** Sends ACP `usage_update` (context used / window) so Matrix shows session context. */
  async #reportContext(turn) {
    const usage = turn.lastAssistant?.usage;
    if (usage === void 0) return;
    const used = (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) + (usage.output ?? 0);
    const state = await this.#client.getState().catch(() => void 0);
    const size = state?.model?.contextWindow;
    if (size === void 0 || size <= 0) return;
    turn.notify({ sessionUpdate: "usage_update", used, size });
  }
  #readState(state) {
    this.#model = state.model === void 0 ? "" : `${state.model.provider}/${state.model.id}`;
    const compat = state.model?.compat;
    this.#midConversationEffort = compat?.supportsMidConvoEffort === true;
    this.#effort = state.thinkingLevel;
  }
  async prompt(blocks, notify) {
    if (this.#turn !== void 0) throw new Error("matrix-pi: a turn is already running");
    const input = prepareInput(blocks);
    const usage = new TurnUsage();
    let settle;
    const settled = new Promise((resolve2) => settle = resolve2);
    const turn = {
      notify,
      usage,
      refusal: void 0,
      lastAssistant: void 0,
      settled: settle
    };
    this.#turn = turn;
    if (!this.#frozen) {
      this.#frozen = true;
      notify({ sessionUpdate: "config_option_update", configOptions: this.configOptions() });
    }
    try {
      await this.#deliverContext(input);
      const disposition = await this.#client.prompt(input.text, input.images);
      let aborted = false;
      if (disposition === "handled") {
        await this.#channel.waitFor((f) => f.body.kind === "refusal", REFUSAL_GRACE_MS, "refusal").catch(() => void 0);
      } else {
        aborted = await settled;
      }
      if (turn.refusal !== void 0) throw new Error(turn.refusal);
      await this.#reportContext(turn);
      return {
        stopReason: stopReason(aborted, turn.lastAssistant),
        usage: usage.acpUsage(),
        meta: usage.meta()
      };
    } finally {
      this.#turn = void 0;
    }
  }
  /** Delivers a steering message into the running turn (`now`) or after it (`next`). */
  async steer(blocks, priority) {
    if (this.#turn === void 0) return "promptRequired";
    const input = prepareInput(blocks);
    await this.#deliverContext(input);
    const disposition = priority === "now" ? await this.#client.steer(input.text, input.images) : await this.#client.followUp(input.text, input.images);
    return disposition === "queued" ? "injected" : "promptRequired";
  }
  async cancel() {
    if (this.#turn !== void 0) await this.#client.abort();
  }
  async close() {
    try {
      await this.#client.stop();
    } finally {
      this.#channel.close();
    }
  }
  async #deliverContext(input) {
    const failure = this.#channel.failure;
    if (failure !== void 0) throw failure;
    if (input.text.trimStart().startsWith("/")) return;
    const deliveryId = randomUUID();
    const accepted = this.#channel.waitFor(
      (f) => f.body.kind === "delivery_state" && f.body.deliveryId === deliveryId,
      ACCEPT_TIMEOUT_MS,
      "context acceptance"
    );
    this.#channel.sendContext(deliveryId, input.items);
    await accepted;
  }
  #onEvent(event) {
    const turn = this.#turn;
    if (turn === void 0) return;
    for (const update of mapEvent(event, this.cwd)) turn.notify(update);
    if (event.type === "message_end" && event.message.role === "assistant") {
      const message = event.message;
      const model = [message.provider, message.model].filter(Boolean).join("/") || "unknown";
      turn.usage.add(model, message.usage);
      turn.lastAssistant = message;
    } else if (event.type === "agent_settled") {
      turn.settled(event.aborted);
    }
  }
  #onFrame(frame) {
    if (frame.body.kind !== "refusal" || this.#turn === void 0) return;
    this.#turn.refusal ??= frame.body.reason;
    void this.#client.abort().catch(() => void 0);
  }
};
function stopReason(aborted, last) {
  if (aborted) return "cancelled";
  if (last?.stopReason === "error") {
    throw new Error(last.errorMessage ?? "matrix-pi: model request failed");
  }
  if (last?.stopReason === "length") return "max_tokens";
  return "end_turn";
}

// packages/acp-adapter/src/agent.ts
var ADAPTER_NAME = "matrix-pi-acp";
var ADAPTER_VERSION = "0.2.2";
function parseSteering(raw) {
  const params = raw ?? {};
  if (typeof params.sessionId !== "string" || !Array.isArray(params.prompt)) {
    throw new Error("invalid _session/steering params");
  }
  const steering = params._meta?.steering;
  return {
    sessionId: params.sessionId,
    prompt: params.prompt,
    priority: steering?.priority === "next" ? "next" : "now"
  };
}
function createAgent(settings2, start = PiSession.start) {
  if (settings2.agentDir !== void 0) {
    prepareAgentDir(settings2.agentDir, {
      deepseekBaseUrl: settings2.deepseekBaseUrl,
      openai: settings2.openai
    });
  }
  const sessions2 = /* @__PURE__ */ new Map();
  const lookup = (sessionId) => {
    const session = sessions2.get(sessionId);
    if (session === void 0) throw new Error(`matrix-pi: unknown session ${sessionId}`);
    return session;
  };
  const open = async (cwd, resumeId) => {
    const session = await start(settings2, cwd, resumeId);
    const previous = sessions2.get(session.id);
    if (previous !== void 0) await previous.close();
    sessions2.set(session.id, session);
    return session;
  };
  const app2 = agent({ name: ADAPTER_NAME }).onRequest("initialize", () => ({
    protocolVersion: PROTOCOL_VERSION2,
    agentCapabilities: {
      loadSession: true,
      promptCapabilities: { image: true, embeddedContext: true }
    },
    agentInfo: { name: ADAPTER_NAME, version: ADAPTER_VERSION },
    authMethods: [],
    _meta: {
      steering: { supported: true, idleBehavior: "promptRequired", priorities: ["now", "next"] }
    }
  })).onRequest("session/new", async ({ params }) => {
    const session = await open(params.cwd);
    return { sessionId: session.id, configOptions: session.configOptions() };
  }).onRequest("session/load", async ({ params }) => {
    const session = await open(params.cwd, params.sessionId);
    return { configOptions: session.configOptions() };
  }).onRequest("session/prompt", async ({ params, client }) => {
    const session = lookup(params.sessionId);
    const notify = (update) => {
      void client.notify("session/update", { sessionId: params.sessionId, update });
    };
    const result = await session.prompt(params.prompt, notify);
    return {
      stopReason: result.stopReason,
      ...result.usage === void 0 ? {} : { usage: result.usage },
      _meta: result.meta
    };
  }).onRequest("session/set_config_option", async ({ params }) => {
    if (typeof params.value !== "string") throw new Error("matrix-pi: unsupported config value");
    const configOptions = await lookup(params.sessionId).configure(params.configId, params.value);
    return { configOptions };
  }).onRequest("session/close", async ({ params }) => {
    const session = sessions2.get(params.sessionId);
    sessions2.delete(params.sessionId);
    await session?.close();
    return {};
  }).onNotification("session/cancel", async ({ params }) => {
    await sessions2.get(params.sessionId)?.cancel();
  }).onRequest("_session/steering", parseSteering, async ({ params }) => {
    const outcome = await lookup(params.sessionId).steer(params.prompt, params.priority);
    return { outcome };
  });
  return { app: app2, sessions: sessions2 };
}

// packages/acp-adapter/src/settings.ts
import { homedir } from "node:os";
import { dirname as dirname3, join as join3 } from "node:path";
import { fileURLToPath } from "node:url";
var SECRET_ENV = ["OPENAI_API_KEY", "MATRIX_PI_OPENAI_API_KEY"];
function scrubSecrets(env = process.env) {
  for (const name of SECRET_ENV) delete env[name];
}
function openaiAccess(env) {
  const apiKey = (env.MATRIX_PI_OPENAI_API_KEY ?? env.OPENAI_API_KEY ?? "").trim();
  if (apiKey === "") return void 0;
  const baseUrl = env.MATRIX_PI_OPENAI_BASE_URL;
  return { apiKey, ...baseUrl === void 0 || baseUrl === "" ? {} : { baseUrl } };
}
function locateExtension() {
  try {
    return fileURLToPath(import.meta.resolve("@matrix-pi/extension"));
  } catch {
    return fileURLToPath(new URL("./matrix-pi-extension.mjs", import.meta.url));
  }
}
function list(value, separator) {
  return (value ?? "").split(separator).map((entry) => entry.trim()).filter((entry) => entry !== "");
}
function settingsFromEnv(env = process.env) {
  const piPackage = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
  const extension = env.MATRIX_PI_EXTENSION ?? locateExtension();
  const stateHome = env.XDG_STATE_HOME ?? join3(homedir(), ".local", "state");
  const providers = list(env.MATRIX_PI_PROVIDERS, ",");
  const protectedRoots = list(env.MATRIX_PI_PROTECTED_ROOTS, ":");
  if (protectedRoots.some((root) => !root.startsWith("/"))) {
    throw new Error("MATRIX_PI_PROTECTED_ROOTS entries must be absolute paths");
  }
  const stateDir = env.MATRIX_PI_STATE_DIR ?? join3(stateHome, "matrix-pi");
  const deepseekBaseUrl = env.MATRIX_PI_DEEPSEEK_BASE_URL ?? env.DEEPSEEK_BASE_URL;
  const openai = openaiAccess(env);
  const needsPrivateDir = deepseekBaseUrl !== void 0 || openai !== void 0;
  return {
    piCli: join3(dirname3(piPackage), "bundle", "cli.js"),
    extension,
    agentDir: env.MATRIX_PI_AGENT_DIR ?? (needsPrivateDir ? join3(stateDir, "agent") : void 0),
    stateDir,
    deepseekBaseUrl,
    openai,
    allowedProviders: providers.length > 0 ? providers : ["google-ai-ultra", "deepseek"],
    model: env.MATRIX_PI_MODEL ?? "google-ai-ultra/gemini-4-neon",
    protectedRoots,
    env: {}
  };
}

// packages/acp-adapter/src/main.ts
if (process.argv.includes("--version")) {
  process.stdout.write(`${ADAPTER_NAME} ${ADAPTER_VERSION}
`);
  process.exit(0);
}
var settings = settingsFromEnv();
scrubSecrets();
var { app, sessions } = createAgent(settings);
var connection = app.connect(
  ndJsonStream(
    Writable.toWeb(process.stdout),
    Readable.toWeb(process.stdin)
  )
);
await connection.closed;
await Promise.allSettled([...sessions.values()].map((session) => session.close()));
