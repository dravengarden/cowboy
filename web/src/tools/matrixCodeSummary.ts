// Display-only projection of Matrix's read programs. Never invoke the code or
// load a JS parser into the transcript. Inspect a bounded prefix and recognize
// literal SDK calls; dynamic expressions stay in the original inspector.
export const ROW_FIELD_LIMIT = 2_000;
export const ROW_SCAN_LIMIT = 16_384;

export function boundedRowText(value: string, max = ROW_FIELD_LIMIT): string {
  const collapsed = value.slice(0, ROW_SCAN_LIMIT).trim().replace(/\s+/gu, " ");
  return collapsed.length > max || value.length > ROW_SCAN_LIMIT
    ? `${collapsed.slice(0, max - 1)}…`
    : collapsed;
}

export function compactId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 11)}…` : value;
}

// Strings, comments and simple regex literals are opaque: a query such as
// "matrix.sessions.info(...)" must not count as another call. This is not a
// JS parser (e.g. we do not resolve aliases or evaluate template expressions).
const TOKEN =
  /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?|`(?:\\[\s\S]|[^`\\])*`?|\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\n\\[])+\/[a-z]*|[\w$]+|[^\s]/gu;

function tokens(source: string): string[] {
  return [...source.matchAll(TOKEN)]
    .map((match) => match[0])
    .filter((token) => !token.startsWith("//") && !token.startsWith("/*"));
}

function literal(token: string | undefined): string | null {
  const quote = token?.[0];
  if (!token || (quote !== "'" && quote !== '"') || token.at(-1) !== quote || token.length < 2)
    return null;
  // Preserve escapes rather than interpreting JS (including escaped delimiters
  // and non-source text). Use double quotes for the displayed search query.
  return boundedRowText(token.slice(1, -1));
}

const SALIENT_KEYS = [
  "session_id",
  "call_id",
  "query",
  "provider",
  "status",
  "workspace",
  "machine",
  "name",
  "path",
  "domain",
  "window",
  "kind",
  "id",
  "title",
] as const;

function displayField(key: string, value: string): string {
  if (key === "query") return `"${value}"`;
  if (key === "session_id" || key === "call_id" || key === "id") return compactId(value);
  return `${key}:${value}`;
}

// Only inspect direct literal positional arguments and object fields. A key
// inside a nested object (or an arbitrary expression) need not be a filter
// on the SDK call itself. Skip nested values without evaluating them.
function callContext(parts: readonly string[], start: number): string {
  const positional: string[] = [];
  const fields = new Map<string, string>();
  const stack: string[] = ["("];
  for (let i = start; i < parts.length; i++) {
    const token = parts[i]!;
    const previous = parts[i - 1];
    const next = parts[i + 1];
    const value = literal(token);
    if (
      stack.length === 1 &&
      value !== null &&
      (previous === "(" || previous === ",") &&
      (next === "," || next === ")")
    ) {
      if (positional.length < 2)
        positional.push(/^(?:sess|call)-/u.test(value) ? compactId(value) : value);
    } else if (
      stack.length === 2 &&
      stack[1] === "{" &&
      (previous === "{" || previous === ",") &&
      next === ":" &&
      (parts[i + 3] === "," || parts[i + 3] === "}")
    ) {
      const key = value ?? token;
      const field = literal(parts[i + 2]);
      if (
        field !== null &&
        SALIENT_KEYS.some((candidate) => candidate === key) &&
        !fields.has(key)
      ) {
        fields.set(key, field);
      }
    }
    if (token === "(" || token === "[" || token === "{") stack.push(token);
    if (token === ")" || token === "]" || token === "}") {
      const expected = token === ")" ? "(" : token === "]" ? "[" : "{";
      if (stack.pop() !== expected || stack.length === 0) break;
    }
  }
  // Search terms distinguish several reads of the same session. Put the
  // query before the session ID so it survives a narrow touch row's ellipsis.
  const query = fields.get("query");
  const selected = SALIENT_KEYS.flatMap((key) => {
    const value = fields.get(key);
    return key === "query" || value == null ? [] : [displayField(key, value)];
  }).slice(0, query === undefined ? 2 : 1);
  return [
    ...(query === undefined ? [] : [displayField("query", query)]),
    ...positional,
    ...selected,
  ].join(" · ");
}

/** Count literal occurrences, not runtime loop iterations or SDK results.
 * The first call supplies context; later distinct calls supply their names.
 * Unrecognized programs fall back to their bounded, whitespace-collapsed code. */
export function summarizeMatrixCode(code: string): string {
  const parts = tokens(code.slice(0, ROW_SCAN_LIMIT));
  const calls = new Map<string, number>();
  let context = "";
  for (let i = 0; i + 5 < parts.length; i++) {
    if (
      (parts[i] !== "matrix" && parts[i] !== "cowboy") ||
      parts[i - 1] === "." ||
      parts[i + 1] !== "." ||
      parts[i + 3] !== "." ||
      parts[i + 5] !== "(" ||
      !/^[A-Za-z_$][\w$]*$/u.test(parts[i + 2]!) ||
      !/^[A-Za-z_$][\w$]*$/u.test(parts[i + 4]!)
    )
      continue;
    const name = `${parts[i + 2]}.${parts[i + 4]}`;
    if (calls.size === 0) context = callContext(parts, i + 6);
    calls.set(name, (calls.get(name) ?? 0) + 1);
  }
  if (!calls.size) return boundedRowText(code);
  return boundedRowText(
    [...calls]
      .map(([name, count], index) =>
        [name + (count > 1 ? ` ×${count}` : ""), index === 0 ? context : ""]
          .filter(Boolean)
          .join(" "),
      )
      .join(" · ") + (code.length > ROW_SCAN_LIMIT ? " · …" : ""),
  );
}
