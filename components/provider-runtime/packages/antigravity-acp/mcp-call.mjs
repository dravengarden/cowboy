// agy 1.5.26+ loads client MCP tools lazily: the model reaches them through
// the built-in `call_mcp_tool` with `{ServerName, ToolName, Arguments}`
// instead of by their own `mcp_<server>_<tool>` name. Every policy in this
// package (the PreToolUse hook, the proxy's permission layer and tool
// provenance) decides on that exact name, so a lazy call is resolved to the
// name it would have had and judged by exactly the same rules. A call that
// cannot be resolved unambiguously has no name, which every policy denies.

export const CALL_MCP_TOOL = "call_mcp_tool";

const SERVER = /^[A-Za-z0-9_.-]{1,64}(?![\s\S])/u;
const TOOL = /^[A-Za-z0-9_-]{1,64}(?![\s\S])/u;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const UNRESOLVED = Object.freeze({ name: undefined, args: undefined, lazy: true });

/** The single value present under any of `keys`, `undefined` when absent, or
 *  `null` when two spellings disagree. */
function field(args, keys) {
  const values = keys.filter((key) => Object.hasOwn(args, key)).map((key) => args[key]);
  if (values.length === 0) return undefined;
  return values.every((value) => value === values[0]) ? values[0] : null;
}

/**
 * The tool a call really invokes: `{name, args, lazy}`. Any name other than
 * `call_mcp_tool` is returned unchanged. A lazy call resolves to
 * `mcp_<ServerName>_<ToolName>` with its inner `Arguments` (an object, or an
 * object encoded as JSON; absent means no arguments).
 */
export function resolveMcpCall(name, args) {
  if (name !== CALL_MCP_TOOL) return { name, args, lazy: false };
  if (!isObject(args)) return UNRESOLVED;
  const server = field(args, ["ServerName", "serverName", "server_name"]);
  const tool = field(args, ["ToolName", "toolName", "tool_name"]);
  if (typeof server !== "string" || !SERVER.test(server)) return UNRESOLVED;
  if (typeof tool !== "string" || !TOOL.test(tool)) return UNRESOLVED;
  let inner = field(args, ["Arguments", "arguments"]);
  if (inner === null) return UNRESOLVED;
  if (inner === undefined) inner = {};
  if (typeof inner === "string") {
    try {
      inner = JSON.parse(inner);
    } catch {
      return UNRESOLVED;
    }
  }
  if (!isObject(inner)) return UNRESOLVED;
  return { name: `mcp_${server}_${tool}`, args: inner, lazy: true };
}
