// Conservative lexical inventory. Type-dependent results and promises belong
// to Clippy/oxlint, not regex guesses about the return type of a function.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { rustCode, stripRustTests, tsCode } from "./check-structure.ts";
import { identifier, ordered, type Registry } from "./signal-registry.ts";

export type Counts = Record<string, number>;
export type Baseline = Record<string, Counts>;
export interface SourceInventory {
  discards: Counts;
  emits: Counts;
  problems: string[];
}
const roots = ["src", "components", "web/src", "apps/native-shell/tauri/src", "plugins"];

export function production(path: string): boolean {
  return (
    roots.some((root) => path.startsWith(root + "/")) &&
    /\.(rs|tsx?)$/.test(path) &&
    !/\.d\.ts$|\.generated\.ts$|(^|[\/._-])tests?([\/._-]|$)|[Tt]ests?\.|[Ff]ixture|[Cc]onformance|[Cc]ontracts\.typecheck|\.isolated\.ts$/.test(
      path,
    ) &&
    !/(^|\/)(vendor|node_modules|target|dist|third_party)\//.test(path) &&
    path !== "components/signal-codes/src/codes.rs"
  );
}

async function paths(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (
      entry.isDirectory() &&
      !["vendor", "node_modules", "target", "dist", "tests", "fixtures", "third_party"].includes(
        entry.name,
      )
    ) {
      files.push(...(await paths(path)));
    } else if (entry.isFile() && production(path)) files.push(path);
  }
  return files;
}

export async function sources(): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const all = (await Promise.all(roots.map(paths))).flat().sort();
  for (const path of all) result.set(path, await readFile(path, "utf8"));
  return result;
}

function bump(counts: Counts, key: string, count = 1): void {
  if (count) counts[key] = (counts[key] ?? 0) + count;
}
function count(code: string, pattern: RegExp): number {
  return [...code.matchAll(pattern)].length;
}

/** End offset of a lexed brace/paren group, or the end of an incomplete file. */
function groupEnd(code: string, start: number): number {
  const open = code[start];
  const close = ({ "(": ")", "{": "}", "[": "]" } as Record<string, string>)[open!];
  let depth = 1;
  for (let i = start + 1; i < code.length; i++) {
    if (code[i] === open) depth++;
    else if (code[i] === close && --depth === 0) return i + 1;
  }
  return code.length;
}

function unobservedErrorArms(code: string, source: string): number {
  let missing = 0;
  for (const match of code.matchAll(
    /\bErr\s*\(\s*(?:mut\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*\)\s*=>\s*/g,
  )) {
    const start = match.index! + match[0].length;
    const end =
      code[start] === "{"
        ? groupEnd(code, start)
        : Math.min(
            code.length,
            code.indexOf("\n", start) < 0 ? code.length : code.indexOf("\n", start),
          );
    const arm = code.slice(start, end);
    for (const log of arm.matchAll(/\b(?:warn|error)!\s*\(/g)) {
      const end = groupEnd(arm, log.index! + log[0].length - 1);
      const body = arm.slice(log.index!, end);
      const original = source.slice(start + log.index!, start + end);
      const name = match[1]!;
      if (
        name === "_" ||
        (!new RegExp(`\\b${name}\\b`).test(body) && !original.includes(`{${name}`))
      )
        missing++;
    }
  }
  return missing;
}

export function discardInventory(path: string, source: string): Counts {
  const rust = path.endsWith(".rs");
  const code = rust ? stripRustTests(rustCode(source)).code : tsCode(source);
  const result: Counts = {};
  if (rust) {
    // An Option that is assigned, passed onward or returned is not discarded.
    for (const match of code.matchAll(/\.\s*ok\s*\(\s*\)\s*;/g)) {
      const at = match.index!;
      const start = Math.max(
        code.lastIndexOf(";", at - 1),
        code.lastIndexOf("{", at - 1),
        code.lastIndexOf("}", at - 1),
      );
      const prefix = code.slice(start + 1, at);
      if (!/\b(?:let|return)\b|(?<![=!<>])=(?!=)/.test(prefix) || /\blet\s+_\s*=/.test(prefix))
        bump(result, "ok_statement");
    }
    bump(
      result,
      "empty_err_arm",
      count(code, /\bErr\s*\(\s*_\s*\)\s*=>\s*(?:\{\s*\}|\(\s*\))\s*(?=,|\}|$)/g),
    );
    bump(result, "map_err_ignore", count(code, /\.\s*map_err\s*\(\s*\|\s*_\s*\|/g));
    bump(
      result,
      "error_arm_without_cause",
      unobservedErrorArms(code, sourceWithoutTests(path, source)),
    );
  } else {
    bump(result, "empty_catch", count(code, /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g));
    bump(
      result,
      "empty_promise_catch",
      count(code, /\.\s*catch\s*\(\s*(?:async\s*)?\(\s*\)\s*=>\s*(?:\{\s*\}|undefined)\s*\)/g),
    );
  }
  return result;
}

function sourceWithoutTests(path: string, source: string): string {
  if (!path.endsWith(".rs")) return source;
  const { spans } = stripRustTests(rustCode(source));
  for (const [start, end] of spans)
    source =
      source.slice(0, start) + source.slice(start, end).replace(/[^\n]/g, " ") + source.slice(end);
  return source;
}

function callArguments(source: string, code: string, start: number): string[] {
  const result: string[] = [];
  const end = groupEnd(code, start);
  let last = start + 1;
  for (let i = last; i < end - 1; i++) {
    if ("({[".includes(code[i]!)) i = groupEnd(code, i) - 1;
    else if (code[i] === ",") {
      result.push(source.slice(last, i).trim());
      last = i + 1;
    }
  }
  result.push(source.slice(last, end - 1).trim());
  return result;
}
function literal(arg: string | undefined): string | undefined {
  return arg?.match(/^["']([a-z][a-z0-9_.-]*)["']$/)?.[1];
}
function checkTsLiterals(
  source: string,
  code: string,
  registered: Map<string, string>,
): { problems: string[]; emitted: Counts } {
  const problems: string[] = [];
  const emitted: Counts = {};
  for (const match of code.matchAll(
    /\b(recordUiEvent|recordUiAnomaly|recordUiBreadcrumb|emitAnomaly|reportClientLog|reportRecovery|reportSyncStorageFailure|networkDiagnostic|deliveryDiagnostic)\s*\(/g,
  )) {
    const args = callArguments(source, code, match.index! + match[0].length - 1);
    const fn = match[1]!;
    let name = literal(
      args[
        fn === "recordUiEvent" || fn === "deliveryDiagnostic"
          ? 2
          : fn === "reportSyncStorageFailure"
            ? 0
            : 1
      ],
    );
    if (!name) continue; // The generated union type checks dynamic expressions.
    if (fn === "networkDiagnostic") name = `network.${name}`;
    if (fn === "deliveryDiagnostic") {
      const domain = literal(args[0]);
      if (!domain) continue;
      name = `${domain}.${name}`;
    }
    const canonical = registered.get(name);
    if (canonical === undefined) problems.push(`undeclared signal literal ${name}`);
    else if (canonical !== name) bump(emitted, canonical);
  }
  return { problems, emitted };
}

// Existing separately bounded telemetry ingress ports cannot report their own
// upload failures through the product HTTP emitter (which would recurse).
const telemetryTransports = new Set([
  "web/src/api/httpClient.ts",
  "web/src/uiTelemetry.ts",
  "web/src/uiSignalPorts.ts",
  "web/src/otelTransport.ts",
  "web/src/performanceCapture.ts",
  "web/src/mainThreadStalls.ts",
  "web/src/observability.ts",
]);

export function productHttpProblems(path: string, source: string): string[] {
  if (
    !path.startsWith("web/src/") ||
    !/\.tsx?$/.test(path) ||
    telemetryTransports.has(path) ||
    /[Bb]rowser(?:Checks|Conformance)?\.tsx?$|\.fixtures\.ts$/.test(path)
  )
    return [];
  const code = tsCode(source);
  // Explicit injected port methods (ports.fetch, mock fetchers) are not
  // global HTTP effects. The default product transport is always apiFetch.
  return /(?:\bglobalThis\s*\.\s*|\bwindow\s*\.\s*|(?<![.\w]))fetch\s*\(/.test(code)
    ? ["raw product HTTP fetch; use apiFetch/apiFetchJson"]
    : [];
}

export function signalInventory(path: string, input: string, registry: Registry): SourceInventory {
  const source = sourceWithoutTests(path, input);
  const code = path.endsWith(".rs") ? rustCode(source) : tsCode(source);
  const emits: Counts = {};
  const problems: string[] = productHttpProblems(path, source);
  const byIdentifier = new Map(ordered(registry).map(([name]) => [identifier(name), name]));
  const byName = new Map(
    ordered(registry).flatMap(
      ([name, row]) =>
        [[name, name], ...(row.legacy_name ? [[row.legacy_name, name]] : [])] as [string, string][],
    ),
  );
  for (const match of code.matchAll(
    /(?:SignalCode|SignalCodes|Signal)\s*(?:::|\.)\s*([A-Z][A-Za-z0-9]*)/g,
  )) {
    const name = byIdentifier.get(match[1]!);
    if (name) bump(emits, name);
    else if (!match[0].startsWith("Signal::"))
      problems.push(`unknown signal identifier ${match[0]}`);
  }
  // Imported literal emit sites (and old revisions for diff comparison) are
  // read from the source, never from the generated catalog itself.
  if (path.endsWith(".rs")) {
    for (const match of code.matchAll(/\bevent_name\s*=\s*("(?: *)")/g)) {
      const literal = source
        .slice(match.index!, match.index! + match[0].length)
        .match(/"([^"]+)"/)?.[1];
      if (!literal) continue;
      const name = byName.get(literal);
      if (name) bump(emits, name);
      else problems.push(`undeclared event_name ${literal}`);
    }
  }
  if (!path.endsWith(".rs")) {
    const checked = checkTsLiterals(source, code, byName);
    problems.push(...checked.problems);
    for (const [name, count] of Object.entries(checked.emitted)) bump(emits, name, count);
  }
  // Stable token references are also consumed by typed helper maps or
  // read-side legacy code projections. Count these to preserve their
  // coverage even where a legacy producer's field is an enum dispatch.
  for (const match of source.matchAll(/["']([a-z][a-z0-9_.-]*)["']/g)) {
    const offset = match.index!;
    if (code[offset] !== '"' && code[offset] !== "'") continue; // comment
    const name = byName.get(match[1]!);
    if (
      name &&
      (name === match[1] || path.endsWith(".rs")) &&
      (!path.endsWith(".rs") ||
        !/event_name\s*=\s*$/.test(source.slice(Math.max(0, offset - 60), offset)))
    )
      bump(emits, name);
    if (!path.endsWith(".rs")) {
      for (const domain of ["network", "draft", "queue", "delivery"]) {
        const full = `${domain}.${match[1]}`;
        if (
          byName.has(full) &&
          (path.includes("UiTelemetry") ||
            source.includes(domain === "network" ? "networkDiagnostic" : "deliveryDiagnostic"))
        )
          bump(emits, full);
      }
    }
  }
  return { discards: discardInventory(path, input), emits, problems };
}

export function crateArea(path: string): string {
  const parts = path.split("/");
  return parts[0] === "components" || parts[0] === "plugins"
    ? `${parts[0]}/${parts[1]}`
    : parts[0]!;
}

export function compareBaseline(actual: Baseline, baseline: Baseline): string[] {
  const errors: string[] = [];
  for (const [path, counts] of Object.entries(actual)) {
    for (const [key, value] of Object.entries(counts)) {
      const allowed = baseline[path]?.[key] ?? 0;
      if (value > allowed) errors.push(`${path}: ${key} ${value} > ${allowed}`);
    }
  }
  return errors;
}

export function totalsByArea(baseline: Baseline): Baseline {
  const totals: Baseline = {};
  for (const [path, counts] of Object.entries(baseline)) {
    const total = (totals[crateArea(path)] ??= {});
    for (const [key, value] of Object.entries(counts)) bump(total, key, value);
  }
  return totals;
}

export function lowerBaseline(actual: Baseline, prior: Baseline): Baseline {
  // Pure moves may redistribute the same kind of allowance within a crate.
  // No new debt can be introduced into that area even by --update.
  const errors = compareBaseline(totalsByArea(actual), totalsByArea(prior));
  if (errors.length) throw new Error(errors.join("\n"));
  return actual;
}

export function sortedBaseline(baseline: Baseline): string {
  return (
    JSON.stringify(
      Object.fromEntries(
        Object.entries(baseline)
          .filter(([, counts]) => Object.keys(counts).length)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([path, counts]) => [
            path,
            Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))),
          ]),
      ),
      null,
      2,
    ) + "\n"
  );
}

/** Actual producers, separate from catalog references. A read-side match or
 * a constant used only by an analytical query cannot replace a removed emit
 * call. Severity is captured at the call site, not inferred solely from the
 * registry's default. Dynamic emit ports retain a conservative inventory. */
export type ProducerInventory = Record<string, Counts>;
const severityNames: Record<string, string> = {
  trace: "debug",
  debug: "debug",
  breadcrumb: "debug",
  info: "info",
  warn: "warning",
  warning: "warning",
  anomaly: "warning",
  error: "error",
  critical: "error",
};

function severity(arg: string | undefined, fallback: string): string {
  const direct = literal(arg);
  if (direct && severityNames[direct]) return severityNames[direct]!;
  if (!arg) return fallback;
  // A dynamic level is not proof of the old failure severity. Explicit
  // choices are conservatively ranked at their lowest admitted level.
  const ranked = ["debug", "info", "warning", "error"];
  const choices = [...arg.matchAll(/["']([a-z]+)["']/g)]
    .map((match) => severityNames[match[1]!])
    .filter(Boolean) as string[];
  return choices.length
    ? choices.sort((a, b) => ranked.indexOf(a) - ranked.indexOf(b))[0]!
    : "debug";
}

function producerNames(expression: string, registry: Registry, prefix?: string): string[] {
  const byIdentifier = new Map(ordered(registry).map(([name]) => [identifier(name), name]));
  const byName = new Map(
    ordered(registry).flatMap(
      ([name, row]) =>
        [[name, name], ...(row.legacy_name ? [[row.legacy_name, name]] : [])] as [string, string][],
    ),
  );
  const names = new Set<string>();
  for (const match of expression.matchAll(
    /(?:SignalCode|SignalCodes|Signal)\s*(?:::|\.)\s*([A-Z][A-Za-z0-9]*)/g,
  )) {
    const name = byIdentifier.get(match[1]!);
    if (name) names.add(name);
  }
  for (const match of expression.matchAll(/["']([a-z][a-z0-9_.-]*)["']/g)) {
    const name = byName.get(prefix ? `${prefix}.${match[1]}` : match[1]!);
    if (name) names.add(name);
  }
  return [...names];
}

function addProducer(
  out: ProducerInventory,
  names: string[],
  level: (name: string) => string,
  unknown?: string,
): void {
  for (const name of names.length ? names : unknown ? [unknown] : [])
    bump((out[name] ??= {}), level(name));
}

function rustProducers(
  source: string,
  code: string,
  registry: Registry,
  out: ProducerInventory,
): void {
  for (const match of code.matchAll(/\b(trace|debug|info|warn|error|event)\s*!\s*\(/g)) {
    const args = callArguments(source, code, match.index! + match[0].length - 1);
    const nameArg = args.find((arg) => /^event_name\s*=/.test(arg));
    const names = producerNames(nameArg ?? "", registry);
    const level =
      match[1] === "event"
        ? (severityNames[
            args[0]?.match(/\b(TRACE|DEBUG|INFO|WARN|ERROR)\b/)?.[1]?.toLowerCase() ?? ""
          ] ?? "debug")
        : severityNames[match[1]!]!;
    addProducer(out, names, () => level, "@rust_log");
  }
  for (const match of code.matchAll(
    /\b(record_failure|observe|observed|observe_io|observe_stderr|entry)\s*\(/g,
  )) {
    const begin = match.index!;
    if (/\bfn\s+$/.test(code.slice(Math.max(0, begin - 24), begin))) continue;
    const args = callArguments(source, code, begin + match[0].length - 1);
    const names = producerNames(match[1] === "entry" ? (args[0] ?? "") : args.join(","), registry);
    if (match[1] === "entry") {
      if (!names.length) continue;
      const n = Number(args[1]);
      addProducer(out, names, (name) =>
        Number.isInteger(n)
          ? n >= 17
            ? "error"
            : n >= 13
              ? "warning"
              : n >= 9
                ? "info"
                : "debug"
          : (registry.codes[name]?.level ?? "debug"),
      );
    } else {
      addProducer(
        out,
        names,
        (name) => registry.codes[name]?.level ?? "warning",
        match[1] === "record_failure" ? "@rust_failure" : undefined,
      );
    }
  }
}

function tsProducers(
  source: string,
  code: string,
  registry: Registry,
  out: ProducerInventory,
): void {
  const calls =
    /\b(recordUiEvent|recordUiAnomaly|recordUiBreadcrumb|emitAnomaly|reportClientLog|reportRecovery|reportSyncStorageFailure|networkDiagnostic|deliveryDiagnostic|record|anomaly|breadcrumb|log)\s*\(/g;
  for (const match of code.matchAll(calls)) {
    const before = code.slice(Math.max(0, match.index! - 40), match.index!);
    if (/\bfunction\s+$/.test(before)) continue;
    const args = callArguments(source, code, match.index! + match[0].length - 1);
    const fn = match[1]!;
    const generic = ["record", "anomaly", "breadcrumb", "log"].includes(fn);
    const codeIndex = ["recordUiEvent", "deliveryDiagnostic", "record"].includes(fn)
      ? 2
      : fn === "reportSyncStorageFailure"
        ? 0
        : 1;
    const prefix =
      fn === "networkDiagnostic"
        ? "network"
        : fn === "deliveryDiagnostic"
          ? literal(args[0])
          : undefined;
    const names = producerNames(args[codeIndex] ?? "", registry, prefix);
    if (generic && !names.length) continue; // unrelated object methods
    const levelIndex = ["recordUiEvent", "record"].includes(fn)
      ? 1
      : ["reportClientLog", "log"].includes(fn)
        ? 0
        : fn === "networkDiagnostic"
          ? 3
          : fn === "deliveryDiagnostic"
            ? 4
            : -1;
    const fixed = ["recordUiBreadcrumb", "breadcrumb"].includes(fn) ? "debug" : "warning";
    addProducer(
      out,
      names,
      (name) =>
        levelIndex >= 0
          ? severity(
              args[levelIndex],
              fn.endsWith("Diagnostic") ? "info" : (registry.codes[name]?.level ?? "debug"),
            )
          : fixed,
      generic ? undefined : `@${fn}`,
    );
  }
}

export function producerInventory(
  path: string,
  input: string,
  registry: Registry,
): ProducerInventory {
  const source = sourceWithoutTests(path, input);
  const out: ProducerInventory = {};
  if (path.endsWith(".rs")) rustProducers(source, rustCode(source), registry, out);
  else tsProducers(source, tsCode(source), registry, out);
  return out;
}
