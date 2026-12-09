// Collapsed rows intentionally inspect only a small, bounded projection of the
// tool payload. The expanded inspector retains the original, unabridged data.
import type { RenderItem } from "../deriveChunks";
import { mcpHeading, mcpIdentity, mcpPresentationIdentity, type McpIdentity } from "./presentation";
import { record } from "./result";
import { extractRawShellCommand } from "./shellPreview";
import { unifiedDiff } from "./diff";

type Tool = Extract<RenderItem, { kind: "tool" }>;
const LIMIT = 16_384;

function short(value: string, max = 100): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function line(value: string): string {
  return short(value.slice(0, LIMIT).trim().replace(/\s+/gu, " "));
}

function scalar(value: unknown): string {
  if (typeof value === "string") return line(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return value != null && typeof value === "object" ? "{…}" : "";
}

function fields(args: Record<string, unknown>, exclude: string[] = []): string {
  const parts: string[] = [];
  for (const key in args) {
    if (exclude.includes(key) || !Object.hasOwn(args, key)) continue;
    const value = scalar(args[key]);
    if (value) parts.push(`${key}=${value}`);
    if (parts.length === 3) break;
  }
  return parts.join(" · ");
}

function pick(args: Record<string, unknown>, ...keys: string[]): string {
  return keys
    .map((key) => scalar(args[key]))
    .filter(Boolean)
    .join(" · ");
}

function shortId(value: unknown): string {
  return typeof value === "string" ? short(value, 12) : "";
}

function operationArgs(name: string, args: Record<string, unknown>): string {
  if (name === "sessions.delegate") return pick(args, "title", "preset");
  if (name === "queue.submit")
    return [shortId(args.session_id), pick(args, "text")].filter(Boolean).join(" · ");
  return (
    [pick(args, "title"), shortId(args.session_id), pick(args, "preset")]
      .filter(Boolean)
      .join(" · ") || fields(args)
  );
}

export function mcpArgsSummary(mcp: McpIdentity): string {
  const args = mcp.arguments;
  const identity = mcpPresentationIdentity(mcp);
  if (identity === "matrix:matrix_execute") {
    const input = record(args.arguments) ?? {};
    const action = typeof args.action === "string" ? args.action : "";
    if (action === "control.apply") {
      const name = typeof input.name === "string" ? input.name : "";
      return [name, operationArgs(name, record(input.input) ?? {})].filter(Boolean).join(" · ");
    }
    return (
      operationArgs(action, input) || fields(args, ["action", "arguments", "operation", "revision"])
    );
  }
  if (identity === "matrix:matrix_read") {
    if (typeof args.help === "string") return "";
    if (typeof args.code === "string") {
      const lines = args.code
        .slice(0, LIMIT)
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith("//"));
      const code =
        lines.find(
          (s) => !/^(?:const|let)\s+\w+\s*=\s*(?:await\s+)?(?:matrix|cowboy)\s*;?$/u.test(s),
        ) ?? lines[0];
      return line(
        (code ?? "").replace(/^(?:return\s+|(?:const|let)\s+\w+\s*=\s*)?(?:await\s+)?/u, ""),
      );
    }
  }
  if (identity.startsWith("zion:memory_"))
    return pick(args, "query", "id", "title") || fields(args, ["help"]);
  return fields(args);
}

// Prefer structured MCP data over its duplicated text. Bound depth, breadth
// and JSON parsing; never stringify a large result merely to populate a row.
function resultEvidence(
  value: unknown,
  parseJson: boolean,
  depth = 0,
  budget = { remaining: 64 },
): unknown[] {
  if (depth > 5 || value == null || budget.remaining-- <= 0) return [];
  if (Array.isArray(value))
    return value.slice(0, 8).flatMap((part) => resultEvidence(part, parseJson, depth + 1, budget));
  if (typeof value === "string") {
    if (parseJson && value.length <= LIMIT && /^\s*[[{]/u.test(value)) {
      try {
        return [JSON.parse(value)];
      } catch {
        /* ordinary text */
      }
    }
    return [value];
  }
  const obj = record(value);
  if (!obj) return [];
  if (obj.type === "content") return resultEvidence(obj.content, parseJson, depth + 1, budget);
  if (obj.type === "tool_result") return resultEvidence(obj.value, parseJson, depth + 1, budget);
  if (obj.structuredContent != null) {
    return [
      obj.structuredContent,
      ...(obj.isError === true ? resultEvidence(obj.content, parseJson, depth + 1, budget) : []),
    ];
  }
  if ("result" in obj && "error" in obj)
    return resultEvidence(obj.error ?? obj.result, parseJson, depth + 1, budget);
  if (Array.isArray(obj.content)) return resultEvidence(obj.content, parseJson, depth + 1, budget);
  if (typeof obj.text === "string") return resultEvidence(obj.text, parseJson, depth + 1, budget);
  return [obj];
}

function countLines(value: string): number {
  if (!value) return 0;
  return value.replace(/\n$/u, "").split("\n").length;
}

function diffSummary(evidence: unknown[], input: Record<string, unknown>): string {
  const diff = evidence.map(record).find((obj) => obj?.type === "diff");
  const before = diff?.oldText ?? input.old_string ?? input.oldText;
  const after = diff?.newText ?? input.new_string ?? input.newText;
  if (typeof before !== "string" || typeof after !== "string") return "";
  const oldText = before;
  const newText = after;
  if (oldText.length + newText.length > LIMIT) return "";
  if (countLines(oldText) * countLines(newText) > 250_000) return "";
  const { added, removed } =
    oldText && newText
      ? unifiedDiff(oldText, newText)
      : { added: countLines(newText), removed: countLines(oldText) };
  return `+${added} −${removed}`;
}

function receiptSummary(obj: Record<string, unknown>): string {
  const status = obj.status;
  if (status === "rejected")
    return ["rejected", scalar(obj.code ?? record(obj.error)?.code ?? obj.error)]
      .filter(Boolean)
      .join(": ");
  if (
    typeof status === "string" &&
    [
      "accepted",
      "existing",
      "applied",
      "unknown",
      "completed",
      "failed",
      "pending",
      "injected",
    ].includes(status)
  ) {
    return [status, shortId(obj.session_id ?? obj.call_id ?? record(obj.session)?.id ?? obj.id)]
      .filter(Boolean)
      .join(" · ");
  }
  return "";
}

function evidenceSummary(evidence: unknown[], kind: string): string {
  for (const value of evidence) {
    const obj = record(value);
    if (obj) {
      const receipt = kind === "mcp" ? receiptSummary(record(obj.receipt) ?? obj) : "";
      if (receipt) return receipt;
      const exit = obj.exit_code ?? obj.exitCode;
      if (typeof exit === "number" && exit !== 0) return `exit ${exit}`;
      if (Array.isArray(obj.hits)) return `${obj.hits.length} hits`;
      if (Array.isArray(obj.matches)) return `${obj.matches.length} hits`;
      if (typeof obj.line_count === "number") return `${obj.line_count} lines`;
      if (typeof obj.byte_count === "number") return `${obj.byte_count} bytes`;
    }
    if (typeof value === "string") {
      const exit = /^Exit code:\s*(-?\d+)/iu.exec(value.slice(0, 64));
      if (exit && Number(exit[1]) !== 0) return `exit ${exit[1]}`;
      if (kind === "read" && evidence.length === 1 && value.length <= LIMIT)
        return countLines(value) === 1 ? "1 line" : `${countLines(value)} lines`;
    }
  }
  return "";
}

function errorLine(evidence: unknown[]): string {
  for (const value of evidence) {
    const obj = record(value);
    const text =
      typeof value === "string"
        ? value
        : (obj?.message ?? obj?.reason ?? record(obj?.error)?.message ?? obj?.error ?? obj?.code);
    if (typeof text !== "string") continue;
    const first = text
      .slice(0, LIMIT)
      .split("\n")
      .map((s) => s.trim())
      .find((s) => s && !/^(?:Exit code:|Wall time:|Output:$)/iu.test(s));
    if (first) return short(first, 300);
  }
  return "";
}

function nativeTitle(item: Tool): string {
  const name = item.toolName.toLowerCase();
  if (/^(grep|glob|search|web_?search|search_query)$/u.test(name) || item.toolKind === "search")
    return "Search";
  if (/fetch/u.test(name) || item.toolKind === "fetch") return "Fetch";
  if (item.toolKind === "execute" || /^(shell|bash|run)$/u.test(name)) return "Shell";
  if (/^(read|view)$/u.test(name) || item.toolKind === "read") return "Read";
  if (/write/u.test(name)) return "Write";
  if (/patch/u.test(name)) return "Patch";
  if (item.toolKind === "edit" || /edit/u.test(name)) return "Edit";
  return item.toolName || item.title || "Tool";
}

function nativeArgs(
  item: Tool,
  title: string,
  input: Record<string, unknown>,
  evidence: unknown[],
): { args: string; path: string } {
  const path =
    input.file_path ??
    input.path ??
    input.file ??
    item.title.match(/^(?:Read|View|Edit|Write|Patch)\s+(\S.*)$/iu)?.[1];
  if (typeof path === "string" && ["Read", "Edit", "Write", "Patch"].includes(title)) {
    const start =
      input.start_line ??
      input.offset ??
      record(Array.isArray(input.locations) ? input.locations[0] : undefined)?.line;
    const end =
      input.end_line ??
      (typeof start === "number" && typeof input.limit === "number"
        ? start + input.limit - 1
        : undefined);
    const range =
      typeof start === "number" ? `${start}${typeof end === "number" ? `–${end}` : ""}` : "";
    return {
      path: path.length > 2_000 ? `…${path.slice(-1_999)}` : path,
      args: title === "Read" ? range : diffSummary(evidence, input),
    };
  }
  if (title === "Shell" && typeof input.command_id === "string")
    return { path: "", args: `Continue ${line(input.command_id)}` };
  if (title === "Search")
    return {
      path: "",
      args:
        pick(input, "pattern", "query", "path", "glob") ||
        line(item.title.replace(/^\w+ search:\s*/iu, "")),
    };
  if (title === "Fetch" && typeof input.url === "string") {
    try {
      const url = new URL(input.url);
      return { path: "", args: line(url.host + url.pathname + url.search) };
    } catch {
      /* raw fallback */
    }
  }
  const fallback = item.title.toLowerCase().startsWith(`${title.toLowerCase()} `)
    ? item.title.slice(title.length + 1)
    : item.title;
  return { path: "", args: item.title !== title ? line(fallback) : fields(input) };
}

export function summarizeToolRow(item: Tool) {
  const mcp = mcpIdentity(item.toolName, item.rawInput, item.title, LIMIT);
  const input = mcp?.arguments ?? record(item.rawInput) ?? {};
  const title = mcp ? mcpHeading(mcp) : nativeTitle(item);
  const evidence = resultEvidence(item.content, mcp !== null);
  const shell = !mcp && title === "Shell" ? extractRawShellCommand(item.rawInput) : null;
  const { args, path } = mcp
    ? { args: mcpArgsSummary(mcp), path: "" }
    : nativeArgs(item, title, input, evidence);
  return {
    title,
    args,
    path,
    mcp,
    input,
    shell,
    result: evidenceSummary(evidence, mcp ? "mcp" : item.toolKind),
    error: item.status === "failed" ? errorLine(evidence) : "",
  };
}

// The hover card is built lazily, only when the ContextDock reveals it.
// Keep pathological fields bounded; the details inspector holds full payloads.
function tooltipValue(value: unknown): string {
  if (typeof value === "string") return short(value, 2_000);
  if (value == null || typeof value !== "object") return String(value);
  const bounded = (value: unknown, depth: number): unknown => {
    if (typeof value === "string") return short(value, 500);
    if (typeof value !== "object" || value == null) return value;
    if (depth >= 3) return "…";
    if (Array.isArray(value))
      return [
        ...value.slice(0, 12).map((v) => bounded(v, depth + 1)),
        ...(value.length > 12 ? ["…"] : []),
      ];
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 12)
        .map(([k, v]) => [k, bounded(v, depth + 1)]),
    );
  };
  return short(JSON.stringify(bounded(value, 0)), 2_000);
}

export function toolTooltipRows(item: Tool, summary: ReturnType<typeof summarizeToolRow>) {
  return [
    ...(item.title !== summary.title
      ? [{ label: "Original title", value: short(item.title, 2_000), mono: true }]
      : []),
    ...(summary.mcp ? [{ label: "Server", value: summary.mcp.server, mono: true }] : []),
    { label: "Tool", value: summary.mcp?.tool ?? (item.toolName || item.toolKind), mono: true },
    ...Object.entries(summary.input)
      .slice(0, 32)
      .map(([label, value]) => ({ label, value: tooltipValue(value), mono: true })),
    ...(summary.result ? [{ label: "Result", value: summary.result }] : []),
    ...(summary.error ? [{ label: "Error", value: summary.error }] : []),
  ];
}
