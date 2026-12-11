// Read-only semantic comparison. The evaluator belongs to the reviewed
// release/database of rules, not to arbitrary code executed from the target.
import { readFile } from "node:fs/promises";
import { Command } from "./lib/command.ts";
import { production, signalInventory, type Baseline } from "./failure-signals-scan.ts";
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
  "tools/failure-signals-diff.ts",
  "tools/failure-signals-typecheck.ts",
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
): Reduction[] {
  const out: Reduction[] = [];
  const old = signalInventory(path, before, oldRegistry).emits;
  const next = signalInventory(path, after, newRegistry).emits;
  for (const [code, count] of Object.entries(old)) {
    const removed = count - (next[code] ?? 0);
    if (removed > 0) out.push({ kind: "emit_site_removed", path, detail: `${code}: ${removed}` });
  }
  const a = exemptionCounts(path, before);
  for (const [kind, count] of Object.entries(exemptionCounts(path, after))) {
    if (count > (a[kind] ?? 0)) out.push({ kind, path, detail: `${a[kind] ?? 0} -> ${count}` });
  }
  return out;
}

async function git(args: string[]): Promise<string> {
  const result = await new Command("git", { args }).output();
  if (!result.success) throw new Error(`git ${args[0]} failed`);
  return new TextDecoder().decode(result.stdout);
}
async function atRevision(base: string, path: string): Promise<string> {
  const entries = await git(["ls-tree", "--name-only", base, "--", path]);
  if (!entries.trim()) return "";
  return git(["show", `${base}:${path}`]);
}
async function working(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export async function compareAgainst(ref: string): Promise<{
  base: string;
  reductions: Reduction[];
  approval_required: string[];
  approval_missing: string[];
}> {
  const base = (await git(["merge-base", "--", ref, "HEAD"])).trim();
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new Error("invalid merge base");
  const files = new Set(
    [
      ...(await git(["diff", "--no-renames", "--name-only", "-z", base, "--"])).split("\0"),
      ...(await git(["ls-files", "--others", "--exclude-standard", "-z"])).split("\0"),
    ].filter(Boolean),
  );
  const current = parseRegistry(await readFile(registryPath, "utf8"));
  const previousText = await atRevision(base, registryPath);
  const previous = previousText ? parseRegistry(previousText) : current;
  const reductions: Reduction[] = previousText ? registryReductions(previous, current) : [];
  const approval_required: string[] = [];
  if (!previousText) {
    reductions.push({ kind: "schema_changed", path: registryPath, detail: "initial registry" });
    approval_required.push(registryPath);
  }
  for (const path of [...files].sort()) {
    if (
      protectedRules.has(path) ||
      path.includes("signal_digest") ||
      path.includes("signal_triage")
    ) {
      reductions.push({ kind: "rule_edited", path, detail: "owner approval required" });
      approval_required.push(path);
    }
    if (production(path)) {
      reductions.push(
        ...sourceReductions(
          path,
          await atRevision(base, path),
          await working(path),
          previous,
          current,
        ),
      );
    }
    if (path === baselinePath) {
      const prior = await atRevision(base, path);
      if (prior)
        reductions.push(...baselineReductions(JSON.parse(prior), JSON.parse(await working(path))));
    }
  }
  const approval_missing: string[] = [];
  if (approval_required.length) {
    const commits = (
      await git(["log", "--no-merges", "--format=%H", `${base}..HEAD`, "--", ...approval_required])
    )
      .trim()
      .split("\n")
      .filter(Boolean);
    for (const commit of commits) {
      const trailers = await git([
        "show",
        "-s",
        "--format=%(trailers:key=Signal-Approval,valueonly)",
        commit,
      ]);
      const approved = trailers.split("\n").some((value) => /^chg-[a-z0-9]+$/.test(value.trim()));
      if (!approved) approval_missing.push(commit);
    }
    if (
      (await git(["diff", "--name-only", "HEAD", "--", ...approval_required])).trim() ||
      approval_required.some((path) => !files.has(path) || !commits.length)
    )
      approval_missing.push("uncommitted");
  }
  return { base, reductions, approval_required, approval_missing };
}
