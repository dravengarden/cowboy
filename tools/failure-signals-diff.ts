// Read-only semantic comparison. The evaluator belongs to the reviewed
// release/database of rules, not to arbitrary code executed from the target.
import { readFile } from "node:fs/promises";
import { RoutedTree } from "./failure-signals-routing.ts";
import { missingRuleApprovals } from "./failure-signals-approval.ts";
import { Command } from "./lib/command.ts";
import {
  production,
  producerInventory,
  producerAliases,
  WAIT_CACHE_ALIASES_PATH,
  type ProducerAliases,
  signalInventory,
  type Baseline,
} from "./failure-signals-scan.ts";
import { rustCode, stripRustTests, tsCode } from "./check-structure.ts";
import {
  levels,
  parseRegistry,
  registryPath,
  type Registry,
  type SignalDefinition,
} from "./signal-registry.ts";

export interface Reduction {
  kind: string;
  path: string;
  detail: string;
}
const baselinePath = "tools/failure-signals-baseline.json";
export const protectedRules = new Set([
  "tools/check-failure-signals.ts",
  "tools/failure-signals-scan.ts",
  "tools/failure-signals-routing.ts",
  "tools/failure-signals-approval.ts",
  "tools/check-structure.ts",
  "tools/lib/command.ts",
  "tools/failure-signals-diff.ts",
  "tools/failure-signals-typecheck.ts",
  "tools/review-signal-risk.ts",
  "components/server-runtime/src/server/managed_calls/coordinator/signal_risk.rs",
  "tools/failure-signals-oxlint.json",
  "tools/signal-registry.ts",
  "tools/generate-signal-codes.ts",
  "components/signal-codes/src/lib.rs",
  "web/src/discardSignal.ts",
]);

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}
function changedFields(previous: SignalDefinition, current: SignalDefinition): string[] {
  return Object.keys(previous.fields).filter(
    (field) => previous.fields[field] !== current.fields[field],
  );
}

/** Top-level registry rules are approval-controlled; adding a declared
 * code row is not a schema edit. Attribute approval to the exact commit
 * which changed the rules, even when the merge base predates the registry. */
export function registryRulesChanged(before: Registry | null, after: Registry | null): boolean {
  if (!before || !after) return before !== after;
  return (
    before.schema !== after.schema ||
    !sameKeys(before.ui_domains, after.ui_domains) ||
    JSON.stringify(Object.entries(before.projection).sort()) !==
      JSON.stringify(Object.entries(after.projection).sort())
  );
}

export function registryReductions(before: Registry, after: Registry): Reduction[] {
  const out: Reduction[] = [];
  const add = (kind: string, detail: string) => out.push({ kind, path: registryPath, detail });
  for (const [code, previous] of Object.entries(before.codes)) {
    const current = after.codes[code];
    if (!current) {
      add("code_removed", code);
      continue;
    }
    if (levels.indexOf(current.level) < levels.indexOf(previous.level)) add("level_lowered", code);
    if (!sameKeys(previous.fingerprint, current.fingerprint)) add("fingerprint_changed", code);
    for (const field of changedFields(previous, current))
      add("field_removed_or_retyped", `${code}.${field}`);
    if (previous.legacy_name !== current.legacy_name || previous.channel !== current.channel)
      add("identity_changed", code);
    if (
      previous.disposition !== current.disposition &&
      ["info", "wontfix"].includes(current.disposition)
    )
      add("disposition_reduced", code);
    if (current.budget !== undefined && current.budget > (previous.budget ?? 0))
      add("budget_increased", code);
    if (current.retired && !previous.retired) add("retired", code);
    for (const test of previous.locked_by ?? [])
      if (!current.locked_by?.includes(test)) add("lock_removed", `${code}: ${test}`);
  }
  for (const [code, current] of Object.entries(after.codes)) {
    if (!before.codes[code] && current.owner === "unassigned") add("new_unassigned", code);
  }
  for (const [name, key] of Object.entries(before.projection)) {
    if (after.projection[name] !== key) add("projection_removed_or_changed", name);
  }
  if (before.schema !== after.schema) add("schema_changed", "registry version");
  return out;
}

export function baselineReductions(before: Baseline, after: Baseline): Reduction[] {
  const out: Reduction[] = [];
  for (const [path, counts] of Object.entries(after)) {
    for (const [key, count] of Object.entries(counts)) {
      const prior = before[path]?.[key] ?? 0;
      if (count > prior)
        out.push({ kind: "baseline_increased", path, detail: `${key}: ${prior} -> ${count}` });
    }
  }
  return out;
}

function exemptionCounts(path: string, input: string): Record<string, number> {
  const rust = path.endsWith(".rs");
  const code = rust ? stripRustTests(rustCode(input)).code : tsCode(input);
  return {
    typed_discard: [
      ...code.matchAll(/\b(?:(?:signals|signal_codes)\s*::\s*discard|discardSignal)\s*\(/g),
    ].filter(
      (match) => !/\bfunction\s+$/.test(code.slice(Math.max(0, match.index! - 24), match.index!)),
    ).length,
    lint_expect: [...code.matchAll(/#\s*\[\s*expect\s*\(/g)].length,
    lint_exemption:
      [...code.matchAll(/#\s*\[\s*allow\s*\(/g)].length +
      [
        ...input.matchAll(
          /(?:oxlint|eslint|biome)-disable|biome-ignore|@ts-expect-error|@ts-ignore/g,
        ),
      ].length,
  };
}

export function sourceReductions(
  path: string,
  before: string,
  after: string,
  oldRegistry: Registry,
  newRegistry: Registry,
  oldAliases: ProducerAliases = new Map(),
  newAliases: ProducerAliases = new Map(),
): Reduction[] {
  const out: Reduction[] = [];
  const old = producerInventory(path, before, oldRegistry, oldAliases);
  const next = producerInventory(path, after, newRegistry, newAliases);
  for (const [code, counts] of Object.entries(old)) {
    const current = next[code] ?? {};
    const total = (entries: Record<string, number>) =>
      Object.values(entries).reduce((a, b) => a + b, 0);
    const removed = total(counts) - total(current);
    if (removed > 0) out.push({ kind: "emit_site_removed", path, detail: `${code}: ${removed}` });
    // Compare the cumulative number at each severity. A lower site can never
    // compensate for a removed higher one, even if a reader retains the code.
    if (
      levels.slice(1).some((level) => {
        const atLeast = (entries: Record<string, number>) =>
          levels.slice(levels.indexOf(level)).reduce((n, key) => n + (entries[key] ?? 0), 0);
        return atLeast(counts) > atLeast(current) + Math.max(0, removed);
      })
    )
      out.push({ kind: "emit_level_lowered", path, detail: code });
  }
  // Preserve visibility into dispatch-map edits for dynamically selected
  // codes without treating every analytical code reference as an emit site.
  if (Object.keys(old).some((code) => code.startsWith("@"))) {
    const bindings = signalInventory(path, before, oldRegistry).emits;
    const following = signalInventory(path, after, newRegistry).emits;
    for (const [code, count] of Object.entries(bindings)) {
      if (!old[code] && count > (following[code] ?? 0))
        out.push({ kind: "signal_binding_removed", path, detail: code });
    }
  }
  const a = exemptionCounts(path, before);
  for (const [kind, count] of Object.entries(exemptionCounts(path, after))) {
    if (count > (a[kind] ?? 0)) out.push({ kind, path, detail: `${a[kind] ?? 0} -> ${count}` });
  }
  return out;
}

async function git(args: string[], routing?: RoutedTree): Promise<string> {
  if (routing) return routing.git(args);
  const result = await new Command("git", { args }).output();
  if (!result.success) throw new Error(`git ${args[0]} failed`);
  return new TextDecoder().decode(result.stdout);
}

async function atRevision(base: string, path: string, routing?: RoutedTree): Promise<string> {
  if (routing) return routing.before(path);
  const entries = await git(["ls-tree", base, "--", path]);
  if (!entries.trim()) return "";
  return git(["cat-file", "blob", `${base}:${path}`]);
}

async function working(path: string, routing?: RoutedTree): Promise<string> {
  if (routing) return routing.after(path);
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function isRule(path: string): boolean {
  return (
    protectedRules.has(path) ||
    path === "flake.nix" ||
    path === "justfile" ||
    path.includes("signal_digest") ||
    path.includes("signal_triage")
  );
}
function evaluatorWiring(source: string): string {
  const start = source.indexOf("review-signal-checker-src =");
  if (start < 0) return "";
  const end = source.indexOf("cowboy-controller-deps =", start);
  return source.slice(start, end < 0 ? undefined : end).trim();
}
function gateWiring(source: string): string {
  const lines = source.split("\n"),
    selected: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (/^failure-signals-(?:check|diff|approval-check)(?: |:)/.test(line)) {
      selected.push(line);
      while (index + 1 < lines.length && /^\s+\S/.test(lines[index + 1]!))
        selected.push(lines[++index]!);
    } else if (
      /failure-signals-(?:check|diff|approval-check)|check-failure-signals\.ts/.test(line) &&
      !line.trimStart().startsWith("#")
    )
      selected.push(line);
  }
  return selected.join("\n");
}
export function ruleChanged(path: string, before: string, after: string): boolean {
  if (path === registryPath)
    return registryRulesChanged(
      before ? parseRegistry(before) : null,
      after ? parseRegistry(after) : null,
    );
  if (path === "flake.nix") return evaluatorWiring(before) !== evaluatorWiring(after);
  if (path === "justfile") return gateWiring(before) !== gateWiring(after);
  return before !== after;
}
function isRelevant(path: string): boolean {
  return path === registryPath || path === baselinePath || isRule(path) || production(path);
}

export async function compareAgainst(
  ref: string,
  reviewRoot?: string,
): Promise<{
  base: string;
  reductions: Reduction[];
  approval_required: string[];
  approval_missing: string[];
}> {
  const routing = reviewRoot === undefined ? undefined : await RoutedTree.open(reviewRoot);
  try {
    return await compareWithTree(ref, routing);
  } finally {
    if (routing) await routing.close();
  }
}

async function compareWithTree(
  ref: string,
  routing?: RoutedTree,
): Promise<{
  base: string;
  reductions: Reduction[];
  approval_required: string[];
  approval_missing: string[];
}> {
  const base = (await git(["merge-base", "--", ref, "HEAD"], routing)).trim();
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new Error("invalid merge base");
  const routedFiles = routing ? await routing.inventory(base, isRelevant) : undefined;
  const currentText = await working(registryPath, routing);
  const previousText = await atRevision(base, registryPath, routing);
  if (!currentText && !previousText)
    return { base, reductions: [], approval_required: [], approval_missing: [] };
  if (!currentText)
    return {
      base,
      reductions: [{ kind: "registry_removed", path: registryPath, detail: "registry removed" }],
      approval_required: [registryPath],
      approval_missing: routing
        ? []
        : await missingRuleApprovals(base, [registryPath], git, atRevision, ruleChanged, working),
    };
  const files =
    routedFiles ??
    new Set(
      [
        ...(
          await git(
            [
              "diff",
              "--no-ext-diff",
              "--no-textconv",
              "--no-renames",
              "--name-only",
              "-z",
              base,
              "--",
            ],
            routing,
          )
        ).split("\0"),
        ...(await git(["ls-files", "--others", "--exclude-standard", "-z"], routing)).split("\0"),
      ].filter(Boolean),
    );
  const current = parseRegistry(currentText);
  const previous = previousText ? parseRegistry(previousText) : current;
  const reductions: Reduction[] = previousText ? registryReductions(previous, current) : [];
  const approval_required: string[] = [];
  const oldAliases = producerAliases(
    await atRevision(base, WAIT_CACHE_ALIASES_PATH, routing),
    previous,
  );
  const newAliases = producerAliases(await working(WAIT_CACHE_ALIASES_PATH, routing), current);
  if (registryRulesChanged(previousText ? previous : null, current)) {
    reductions.push({
      kind: "schema_changed",
      path: registryPath,
      detail: previousText ? "registry rules" : "initial registry",
    });
    approval_required.push(registryPath);
  }
  for (const path of [...files].sort()) {
    if (
      isRule(path) &&
      ruleChanged(path, await atRevision(base, path, routing), await working(path, routing))
    ) {
      reductions.push({ kind: "rule_edited", path, detail: "owner approval required" });
      approval_required.push(path);
    }
    if (production(path)) {
      reductions.push(
        ...sourceReductions(
          path,
          await atRevision(base, path, routing),
          await working(path, routing),
          previous,
          current,
          oldAliases,
          newAliases,
        ),
      );
    }
    if (path === baselinePath) {
      const prior = await atRevision(base, path, routing);
      if (prior)
        reductions.push(
          ...baselineReductions(JSON.parse(prior), JSON.parse(await working(path, routing))),
        );
    }
  }
  const approval_missing =
    !routing && approval_required.length
      ? await missingRuleApprovals(base, approval_required, git, atRevision, ruleChanged, working)
      : [];
  return { base, reductions, approval_required, approval_missing };
}
