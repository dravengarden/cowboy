// Read-only semantic comparison. The evaluator belongs to the reviewed
// release/database of rules, not to arbitrary code executed from the target.
import { readFile, open, type FileHandle } from "node:fs/promises";
import { constants } from "node:fs";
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

const MAX_ROUTING_FILE = 2 * 1024 * 1024;
const MAX_ROUTING_FILES = 256;
const MAX_ROUTING_BYTES = 16 * 1024 * 1024;
type Routing = { bytes: number };
async function git(args: string[], routing?: Routing): Promise<string> {
  const options = routing
    ? {
        args: [
          "-c",
          "core.fsmonitor=false",
          "-c",
          "core.hooksPath=/dev/null",
          "-c",
          "diff.autoRefreshIndex=false",
          "-c",
          "diff.external=",
          ...args,
        ],
        clearEnv: true,
        env: {
          PATH: process.env.PATH ?? "",
          GIT_OPTIONAL_LOCKS: "0",
          GIT_TERMINAL_PROMPT: "0",
          GIT_NO_LAZY_FETCH: "1",
          GIT_ALLOW_PROTOCOL: "",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
        },
        signal: AbortSignal.timeout(1500),
        stdout: "piped" as const,
        stderr: "null" as const,
      }
    : { args };
  if (!routing) {
    const result = await new Command("git", options).output();
    if (!result.success) throw new Error(`git ${args[0]} failed`);
    return new TextDecoder().decode(result.stdout);
  }
  const child = new Command("git", options).spawn();
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let value = "";
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      routing.bytes += part.value.byteLength;
      if (bytes > MAX_ROUTING_FILE || routing.bytes > MAX_ROUTING_BYTES)
        throw new Error("routing_read_limit");
      value += decoder.decode(part.value, { stream: true });
    }
    value += decoder.decode();
    if (!(await child.status).success) throw new Error("routing_git_failed");
    return value;
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function atRevision(base: string, path: string, routing?: Routing): Promise<string> {
  const entries = await git(["ls-tree", base, "--", path], routing);
  if (!entries.trim()) return "";
  if (routing && !/^100(?:644|755) blob /.test(entries)) throw new Error("routing_nonregular_file");
  // cat-file reads the committed blob; no text conversion or external diff.
  return git(["cat-file", "blob", `${base}:${path}`], routing);
}

/** Linux Controller reader: retain each parent directory descriptor, refuse
 * links/nonregular files and bound bytes before reading. No workspace-owned
 * executable or path outside the original observation is consulted. */
async function readRouted(path: string, routing: Routing): Promise<string> {
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes("\0")))
    throw new Error("routing_invalid_path");
  const dirFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  let dir: FileHandle = await open(".", dirFlags);
  try {
    for (const part of parts.slice(0, -1)) {
      const child = await open(`/proc/self/fd/${dir.fd}/${part}`, dirFlags);
      await dir.close();
      dir = child;
    }
    const file = await open(
      `/proc/self/fd/${dir.fd}/${parts.at(-1)}`,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.size > MAX_ROUTING_FILE ||
        routing.bytes + stat.size > MAX_ROUTING_BYTES
      )
        throw new Error("routing_read_limit");
      const data = Buffer.alloc(Math.min(stat.size + 1, MAX_ROUTING_FILE + 1));
      // A concurrently growing file may not make the checker unbounded.
      const { bytesRead } = await file.read(data, 0, data.length, 0);
      if (bytesRead !== stat.size) throw new Error("routing_file_changed");
      routing.bytes += bytesRead;
      return new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, bytesRead));
    } finally {
      await file.close();
    }
  } finally {
    await dir.close();
  }
}
async function working(path: string, routing?: Routing): Promise<string> {
  try {
    return routing ? await readRouted(path, routing) : await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export async function compareAgainst(
  ref: string,
  routeOnly = false,
): Promise<{
  base: string;
  reductions: Reduction[];
  approval_required: string[];
  approval_missing: string[];
}> {
  const routing = routeOnly ? { bytes: 0 } : undefined;
  const base = (await git(["merge-base", "--", ref, "HEAD"], routing)).trim();
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new Error("invalid merge base");
  const currentText = await working(registryPath, routing);
  const previousText = await atRevision(base, registryPath, routing);
  if (!currentText && !previousText)
    return { base, reductions: [], approval_required: [], approval_missing: [] };
  if (!currentText)
    return {
      base,
      reductions: [{ kind: "registry_removed", path: registryPath, detail: "registry removed" }],
      approval_required: [registryPath],
      approval_missing: [],
    };
  const files = new Set(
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
  if (routing && files.size > MAX_ROUTING_FILES) throw new Error("routing_file_limit");
  const current = parseRegistry(currentText);
  const previous = previousText ? parseRegistry(previousText) : current;
  const reductions: Reduction[] = previousText ? registryReductions(previous, current) : [];
  const approval_required: string[] = [];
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
          await atRevision(base, path, routing),
          await working(path, routing),
          previous,
          current,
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
  const approval_missing: string[] = [];
  if (!routeOnly && approval_required.length) {
    const commits = (
      await git(["log", "--no-merges", "--format=%H", `${base}..HEAD`, "--", ...approval_required])
    )
      .trim()
      .split("\n")
      .filter(Boolean);
    for (const commit of commits) {
      const changed = (
        await git([
          "diff-tree",
          "--no-commit-id",
          "--name-only",
          "-r",
          commit,
          "--",
          ...approval_required,
        ])
      )
        .trim()
        .split("\n");
      // A registry created during this range can have ordinary code additions
      // in later commits. Do not charge those rows with the schema's approval.
      if (changed.every((path) => path === registryPath)) {
        const before = await atRevision(commit + "^", registryPath);
        const after = await atRevision(commit, registryPath);
        if (
          !registryRulesChanged(
            before ? parseRegistry(before) : null,
            after ? parseRegistry(after) : null,
          )
        )
          continue;
      }
      const trailers = await git([
        "show",
        "-s",
        "--format=%(trailers:key=Signal-Approval,valueonly)",
        commit,
      ]);
      const approved = trailers.split("\n").some((value) => /^chg-[a-z0-9]+$/.test(value.trim()));
      if (!approved) approval_missing.push(commit);
    }
    const dirty = (await git(["diff", "--name-only", "HEAD", "--", ...approval_required]))
      .trim()
      .split("\n")
      .filter(Boolean);
    const registryDirty =
      approval_required.includes(registryPath) &&
      registryRulesChanged(
        (await atRevision("HEAD", registryPath))
          ? parseRegistry(await atRevision("HEAD", registryPath))
          : null,
        current,
      );
    if (
      dirty.some((path) => path !== registryPath) ||
      registryDirty ||
      approval_required.some((path) => !files.has(path) || !commits.length)
    ) {
      approval_missing.push("uncommitted");
    }
  }
  return { base, reductions, approval_required, approval_missing };
}
