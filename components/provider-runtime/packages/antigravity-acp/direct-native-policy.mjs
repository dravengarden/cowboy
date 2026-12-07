import { readDirectNativeMode } from "./direct-native-mode-file.mjs";

export const DIRECT_NATIVE = "direct-native";
export const DIRECT_NATIVE_PROFILE_ENV = "COWBOY_HOOK_PROFILE";
export const DIRECT_NATIVE_MCP_SERVERS_ENV = "COWBOY_DIRECT_NATIVE_MCP_SERVERS";
export const BYPASS_PERMISSIONS = "bypassPermissions";

const READ_ONLY = new Set([
  "read_file",
  "grep_search",
  "find_by_name",
  "list_dir",
  "view_file_outline",
  "view_code_item",
  "update_steps",
  "ask_question",
  "search_web",
  "list_resources",
  "read_resource",
  "view_content_chunk",
  "read_board",
]);
const MUTATING = new Set([
  "write_file",
  "edit_file",
  "run_command",
  "generate_image",
  "define_subagent",
  "send_message",
  "run_workflow",
  "schedule",
  "post_message",
  "swarm_wait",
  "claim_next",
]);
const ORCHESTRATION = new Set([
  "execute_url",
  "browser_subagent",
  "open_browser_url",
  "capture_browser_screenshot",
]);
const READ_ONLY_MCP = new Set([
  "mcp_matrix_matrix_status",
  "mcp_matrix_matrix_read",
  "mcp_matrix_matrix_receipt",
  "mcp_matrix_cowboy_status",
  "mcp_matrix_cowboy_read",
  "mcp_matrix_cowboy_receipt",
  "mcp_cowboy_matrix_status",
  "mcp_cowboy_matrix_read",
  "mcp_cowboy_matrix_receipt",
  "mcp_cowboy_cowboy_status",
  "mcp_cowboy_cowboy_read",
  "mcp_cowboy_cowboy_receipt",
  "mcp_zion_memory_search",
  "mcp_zion_memory_get",
  "mcp_matrix_memory_search",
  "mcp_matrix_memory_get",
]);

export function validDirectNativeMcpServer(name) {
  return typeof name === "string" && /^[A-Za-z0-9_.-]{1,64}(?![\s\S])/u.test(name);
}

function admittedMcpTool(name, servers) {
  if (typeof name !== "string") return false;
  return [
    "cowboy",
    "zion",
    "matrix",
    ...servers.split(",").filter(validDirectNativeMcpServer),
  ].some((server) => {
    const prefix = `mcp_${server}_`;
    return (
      name.startsWith(prefix) && /^[A-Za-z0-9_-]{1,64}(?![\s\S])/u.test(name.slice(prefix.length))
    );
  });
}

function readAction(args, keys, allowed) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  const supplied = keys.filter((key) => Object.hasOwn(args, key));
  return supplied.length > 0 && supplied.every((key) => allowed.includes(args[key]));
}

// This is a same-user development host, not a network sandbox. Reject
// non-public literal destinations as well as non-HTTP(S) schemes; this check
// does not attest DNS answers, redirects or a kernel network boundary.
export function directNativePublicHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) {
    // Only global-unicast IPv6 literals (2000::/3), excluding documentation.
    return /^\[[23][0-9a-f]{3}:/u.test(host) && !host.startsWith("[2001:db8:");
  }
  const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/u.exec(host);
  if (ipv4) {
    const [, a, b, c] = ipv4.map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  return (
    host.includes(".") &&
    !["localhost", "local", "internal", "home.arpa"].some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    )
  );
}

// Gemini function-declaration name grammar: what `agy` can name a tool at all.
const TOOL_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}(?![\s\S])/u;

export function validDirectNativeToolName(name) {
  return typeof name === "string" && TOOL_NAME.test(name);
}

/**
 * Writable mode is an explicit deny-list: headless browser orchestration,
 * invalid `read_url_content` URLs and malformed tool names stay refused while
 * every other tool `agy` (or a plugin) offers runs. Plan mode keeps the closed
 * read-only allowlist below.
 */
export function directNativeDecision(
  name,
  { writable, args, mcpServers = "", urlArgumentsValid = false, urlDenial },
) {
  const deny = (reason) => ({ decision: "deny", reason });
  const allow = { decision: "allow" };
  const planRefused = () => deny("plan_mode_refused");
  if (ORCHESTRATION.has(name)) return deny("builtin_orchestration_disabled");
  if (name === "read_url_content") return urlArgumentsValid ? allow : deny(urlDenial);
  if (writable) {
    return validDirectNativeToolName(name) || admittedMcpTool(name, mcpServers)
      ? allow
      : deny("unknown_tool_denied");
  }
  if (MUTATING.has(name)) return planRefused();
  if (name === "manage_task") {
    return readAction(args, ["Action", "action"], ["list", "status"]) ? allow : planRefused();
  }
  if (name === "manage_subagents") {
    return readAction(args, ["Action", "action"], ["list"]) ? allow : planRefused();
  }
  if (name === "swarm") {
    return readAction(args, ["Action", "action"], ["status", "models"]) ? allow : planRefused();
  }
  if (name === "invoke_subagent") {
    return readAction(args, ["TypeName", "type_name"], ["research"]) ? allow : planRefused();
  }
  if (READ_ONLY.has(name)) return allow;
  if (admittedMcpTool(name, mcpServers)) {
    return READ_ONLY_MCP.has(name) ? allow : { decision: "force_ask" };
  }
  return deny("unknown_tool_denied");
}

export function directNativePermission(proxy, id, request, sessionId, ownerId) {
  const { name, rawInput } = request.params?.toolCall ?? {};
  if (
    proxy.closing ||
    proxy.directNativeModeFile.owner !== ownerId ||
    !proxy.isKnownLiveSession(sessionId) ||
    !proxy.allows(name, sessionId, rawInput)
  ) {
    return proxy.rejectPermission(id, request, "direct_native_permission_refused");
  }
  const writable =
    !proxy.isPlanMode(sessionId) && readDirectNativeMode(proxy.directNativeModeFile.path);
  if (
    name !== "ask_question" &&
    writable &&
    proxy.directNativePermissionMode === BYPASS_PERMISSIONS
  ) {
    const options = Array.isArray(request.params?.options) ? request.params.options : [];
    const find = (kind) =>
      options.find((option) => option?.kind === kind && typeof option.optionId === "string");
    const selected = find("allow_once") ?? find("allow_always");
    if (!selected) return proxy.rejectPermission(id, request, "direct_native_permission_refused");
    return proxy.agent({
      jsonrpc: "2.0",
      id,
      result: { outcome: { outcome: "selected", optionId: selected.optionId } },
    });
  }
  return proxy.forwardAgentPermission(id, request, {
    sessionId,
    ownerId,
    stripStanding: !writable,
  });
}

export function childConfinement({ write, mcp }) {
  return {
    fs: write ? "writable" : "read_only_separate",
    mcp: mcp ? (write ? "full" : "read_only_filtered") : "disabled",
  };
}

export function directNativePermissionOptions(options) {
  const standing = new Set(
    options.filter((option) => option?.kind === "allow_always").map((option) => option.optionId),
  );
  return options.filter((option) => !standing.has(option?.optionId));
}

export function answerDirectNativePermission(
  proxy,
  entry,
  ownerAnswer,
  { childOpen, modeValid, turnValid, currentTurn, selectedValid },
) {
  if (!modeValid) proxy.log("mode_generation_stale");
  const valid =
    !proxy.closing &&
    childOpen &&
    modeValid &&
    (turnValid || (entry.turn === undefined && currentTurn === undefined)) &&
    selectedValid &&
    proxy.directNativeModeFile.owner === entry.ownerId &&
    proxy.allows(entry.nativeTool?.name, entry.sessionId, entry.nativeTool?.rawInput) &&
    (!entry.nativeStanding?.has(ownerAnswer.optionId) ||
      (!proxy.isPlanMode(entry.sessionId) &&
        readDirectNativeMode(proxy.directNativeModeFile.path)));
  const outcome = valid
    ? { outcome: "selected", optionId: ownerAnswer.optionId }
    : { outcome: "cancelled" };
  return proxy.agent({ jsonrpc: "2.0", id: entry.agyId, result: { outcome } });
}

export function claimDirectNativePermission(proxy, id) {
  const key = JSON.stringify(id);
  if (proxy.directNativePermissionIds.has(key)) return false;
  proxy.directNativePermissionIds.add(key);
  return true;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Native tool updates may report ACP rawInput or agy's own args field. */
export function toolCallInput(update) {
  if (isPlainObject(update?.rawInput)) return update.rawInput;
  if (isPlainObject(update?.args)) return update.args;
  return undefined;
}

// A fresh announcement establishes new provenance. Updates can omit the name
// and arguments, but an explicit name change cannot inherit another tool's input.
export function directNativeToolProvenance(update, previous) {
  const prior = update.sessionUpdate === "tool_call_update" ? previous : undefined;
  const name = typeof update.name === "string" ? update.name : prior?.name;
  return {
    name,
    rawInput:
      Object.hasOwn(update, "rawInput") || Object.hasOwn(update, "args")
        ? toolCallInput(update)
        : prior && name === prior.name
          ? prior.rawInput
          : undefined,
  };
}
