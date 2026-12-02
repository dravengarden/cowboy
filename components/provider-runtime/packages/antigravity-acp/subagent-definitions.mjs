// Subagent type registry for Antigravity M3 (docs/antigravity-m3-complete-subagents.md §4.1).
//
// Built-in immutable types:
//   - `self`: full-capability subagent inheriting workspace and child-allowed MCP tools.
//   - `research`: strictly read-only subagent with no write tools and no MCP tools.
// Custom types defined via `DefineSubagent` are validated, bounded (`MAX_DEFINED_TYPES = 32`),
// and cannot shadow built-ins.
import { ToolError } from "./facade-tools.mjs";

export const MAX_DEFINED_TYPES = 32;
export const MAX_DESCRIPTION_BYTES = 1024;
export const MAX_SYSTEM_PROMPT_BYTES = 32 * 1024;
const TYPE_NAME_RE = /^[a-z][a-z0-9_-]{0,47}$/;

export const BUILTIN_SUBAGENT_TYPES = Object.freeze({
  self: Object.freeze({
    name: "self",
    description:
      "Full-capability subagent inheriting the parent workspace, file/command tools, and child-safe MCP tools.",
    systemPrompt: "",
    enableWriteTools: true,
    enableMcpTools: true,
    builtIn: true,
  }),
  research: Object.freeze({
    name: "research",
    description:
      "Strictly read-only research subagent (ReadFile, ListDirectory, SearchFiles, UpdatePlan; no writes, no shell commands, no MCP tools).",
    systemPrompt:
      "You are a read-only research subagent. Inspect files and search the codebase without modifying files, running arbitrary shell commands, or calling MCP tools. Return a concise, well-cited report.",
    enableWriteTools: false,
    enableMcpTools: false,
    builtIn: true,
  }),
});

export function validateSubagentDefinition(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ToolError("DefineSubagent requires an object");
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!TYPE_NAME_RE.test(name)) {
    throw new ToolError(
      "DefineSubagent name must match ^[a-z][a-z0-9_-]{0,47}$ (lowercase letters, digits, _, -)",
    );
  }
  if (Object.hasOwn(BUILTIN_SUBAGENT_TYPES, name)) {
    throw new ToolError(`Subagent type "${name}" is built-in and cannot be redefined.`);
  }
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!description || Buffer.byteLength(description) > MAX_DESCRIPTION_BYTES) {
    throw new ToolError(
      `DefineSubagent description must be non-empty and at most ${MAX_DESCRIPTION_BYTES} bytes.`,
    );
  }
  const systemPrompt = typeof input.system_prompt === "string" ? input.system_prompt.trim() : "";
  if (!systemPrompt || Buffer.byteLength(systemPrompt) > MAX_SYSTEM_PROMPT_BYTES) {
    throw new ToolError(
      `DefineSubagent system_prompt must be non-empty and at most ${MAX_SYSTEM_PROMPT_BYTES} bytes.`,
    );
  }
  const enableWriteTools =
    input.enable_write_tools === undefined ? false : input.enable_write_tools;
  if (typeof enableWriteTools !== "boolean") {
    throw new ToolError("DefineSubagent enable_write_tools must be a boolean.");
  }
  const enableMcpTools = input.enable_mcp_tools === undefined ? false : input.enable_mcp_tools;
  if (typeof enableMcpTools !== "boolean") {
    throw new ToolError("DefineSubagent enable_mcp_tools must be a boolean.");
  }
  return Object.freeze({
    name,
    description,
    systemPrompt,
    enableWriteTools,
    enableMcpTools,
    builtIn: false,
  });
}

export class SubagentDefinitions {
  constructor() {
    /** @type {Map<string, Readonly<object>>} */
    this.custom = new Map();
  }

  get(name) {
    if (typeof name !== "string" || !name) return undefined;
    if (Object.hasOwn(BUILTIN_SUBAGENT_TYPES, name)) return BUILTIN_SUBAGENT_TYPES[name];
    return this.custom.get(name);
  }

  resolve(name) {
    const target = name === undefined || name === "" ? "self" : String(name).trim();
    const def = this.get(target);
    if (!def) {
      throw new ToolError(
        `Unknown subagent type "${target}". Use "self", "research", or define one with DefineSubagent first.`,
      );
    }
    return def;
  }

  define(input) {
    const def = validateSubagentDefinition(input);
    if (!this.custom.has(def.name) && this.custom.size >= MAX_DEFINED_TYPES) {
      throw new ToolError(
        `Cannot define more than ${MAX_DEFINED_TYPES} custom subagent types in one session.`,
      );
    }
    this.custom.set(def.name, def);
    return def;
  }

  isStrictlyReadOnly(typeName) {
    const target = typeName === undefined || typeName === "" ? "self" : String(typeName).trim();
    const def = this.get(target);
    return def !== undefined && !def.enableWriteTools && !def.enableMcpTools;
  }

  list() {
    return [BUILTIN_SUBAGENT_TYPES.self, BUILTIN_SUBAGENT_TYPES.research, ...this.custom.values()];
  }
}
