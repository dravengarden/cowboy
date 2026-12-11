// Vendored from dravengarden/matrix-pi@36c4be0 (just bundle): packages/extension/src/index.ts.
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
  return {
    v: 1,
    session: value.session,
    socket: value.socket,
    allowedProviders: allowed,
    writeRoots: absoluteList(value.writeRoots, "writeRoots", false),
    protectedRoots: absoluteList(value.protectedRoots, "protectedRoots", true)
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
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
import { createConnection } from "node:net";
var ExtensionChannel = class _ExtensionChannel {
  #socket;
  #encoder;
  #decoder;
  #pending = [];
  #nativeSession = "";
  #failure;
  constructor(socket, session) {
    this.#socket = socket;
    this.#encoder = new FrameEncoder(session);
    this.#decoder = new FrameDecoder(session);
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => this.#onData(chunk));
    socket.on("error", (error) => {
      this.#failure = error;
    });
    socket.on("close", () => {
      this.#failure ??= new Error("matrix-pi side channel closed");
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
  hello(nativeSession, extensionVersion, piVersion) {
    this.#nativeSession = nativeSession;
    this.#decoder.bindNativeSession(nativeSession);
    this.#pending.length = 0;
    this.#send({ kind: "hello", extensionVersion, piVersion });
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
  prefix(staticFingerprint, historyPrefixOk, historyBoundaryBytes) {
    this.#send({
      kind: "prefix_fingerprint",
      staticFingerprint,
      historyPrefixOk,
      historyBoundaryBytes
    });
  }
  refusal(reason) {
    if (this.#failure === void 0) this.#send({ kind: "refusal", reason });
  }
  invalidation(reason) {
    this.#send({ kind: "invalidation", reason });
  }
  close() {
    this.#socket.end();
  }
  #send(body) {
    this.#socket.write(this.#encoder.encode(this.#nativeSession, body));
  }
  #onData(chunk) {
    try {
      for (const frame of this.#decoder.push(chunk)) {
        if (frame.body.kind !== "context_items") continue;
        this.#pending.push({ deliveryId: frame.body.deliveryId, items: frame.body.items });
        this.#send({
          kind: "delivery_state",
          deliveryId: frame.body.deliveryId,
          state: "accepted"
        });
      }
    } catch (error) {
      this.#failure = error instanceof Error ? error : new Error(String(error));
      this.#socket.destroy();
    }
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
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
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
function decideWrite(rawPath, cwd, writeRoots, protectedRoots) {
  const target = canonicalPath(resolve(cwd, rawPath));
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
    (key, inner) => key === "cache_control" ? void 0 : inner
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
  observe(payload) {
    const parts = splitPayload(payload);
    const staticFingerprint = sha256(parts.staticJson);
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

// packages/extension/src/index.ts
var EXTENSION_VERSION = "0.2.0";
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
  const tracker = new PrefixTracker();
  const ledger = new ContextLedger();
  const resync = (ctx) => {
    tracker.reset();
    ledger.rebuild(retainedUserTexts(ctx));
  };
  pi.on("session_start", (_event, ctx) => {
    resync(ctx);
    channel.hello(ctx.sessionManager.getSessionId(), EXTENSION_VERSION, PI_VERSION);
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
  pi.on("before_provider_request", (event, ctx) => {
    const reason = refusal(ctx);
    if (reason !== void 0) {
      channel.refusal(reason);
      return void 0;
    }
    const observation = tracker.observe(event.payload);
    channel.prefix(
      observation.staticFingerprint,
      observation.historyPrefixOk && !observation.staticChanged,
      observation.historyBoundaryBytes
    );
    return void 0;
  });
  const gatewayHeaders = parseHeaderLines(process.env[GATEWAY_HEADERS_ENV]);
  pi.on("before_provider_headers", (event, ctx) => {
    if (ctx.model?.provider !== "deepseek") return;
    for (const [name, value] of Object.entries(gatewayHeaders)) event.headers[name] = value;
  });
  pi.on("cache_warming_decision", () => {
    return { action: "stop" };
  });
  pi.on("tool_call", (event, ctx) => {
    if (channel.failure !== void 0) {
      return { block: true, reason: "matrix-pi: side channel unavailable" };
    }
    if (isToolCallEventType("write", event) || isToolCallEventType("edit", event)) {
      const decision = decideWrite(
        event.input.path,
        ctx.cwd,
        config.writeRoots,
        config.protectedRoots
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
