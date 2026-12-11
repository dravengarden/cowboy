import { readFile, writeFile } from "node:fs/promises";
import { generateRust, generateTypeScript } from "./generate-signal-codes.ts";
import { floatingPromises, responseBodyProblems } from "./failure-signals-typecheck.ts";
import { parseRegistry, registryPath } from "./signal-registry.ts";
import {
  type Baseline,
  compareBaseline,
  lowerBaseline,
  signalInventory,
  producerInventory,
  producerAliases,
  WAIT_CACHE_ALIASES_PATH,
  sortedBaseline,
  sources,
  totalsByArea,
} from "./failure-signals-scan.ts";

export const baselinePath = "tools/failure-signals-baseline.json";

async function check(): Promise<void> {
  const registry = parseRegistry(await readFile(registryPath, "utf8"));
  const problems: string[] = [];
  for (const [path, expected] of [
    ["components/signal-codes/src/codes.rs", generateRust(registry)],
    ["web/src/signalCodes.generated.ts", generateTypeScript(registry)],
  ] as const) {
    if ((await readFile(path, "utf8")) !== expected)
      problems.push(`${path}: generated file is stale`);
  }
  const actual: Baseline = {};
  const emitted = new Set<string>();
  const inputs = await sources();
  const aliases = producerAliases(inputs.get(WAIT_CACHE_ALIASES_PATH) ?? "", registry);
  for (const [path, source] of inputs) {
    const result = signalInventory(path, source, registry);
    if (Object.keys(result.discards).length) actual[path] = result.discards;
    for (const code of Object.keys(producerInventory(path, source, registry, aliases)))
      if (Object.hasOwn(registry.codes, code)) emitted.add(code);
    problems.push(...result.problems.map((problem) => `${path}: ${problem}`));
  }
  for (const [code, def] of Object.entries(registry.codes)) {
    if (!def.retired && !emitted.has(code)) problems.push(`${code}: declared but unused`);
    for (const anchor of def.locked_by ?? []) {
      const separator = anchor.lastIndexOf("::");
      const path = anchor.slice(0, separator);
      const test = anchor.slice(separator + 2);
      const source = separator < 0 ? "" : await readFile(path, "utf8").catch(() => "");
      const escaped = test.replace(/[.*+?^$${}()|[\]\\]/g, "\\$&");
      const declared = path.endsWith(".rs")
        ? new RegExp(`\\bfn\\s+${escaped}\\s*\\(`).test(source)
        : new RegExp(`\\btest\\s*\\(\\s*["']${escaped}["']`).test(source);
      if (!test || !declared) problems.push(`${code}: missing locked_by test ${anchor}`);
    }
  }
  const initialize = process.argv.includes("--init");
  const update = process.argv.includes("--update");
  if (process.argv.includes("--type-aware") || initialize || update) {
    problems.push(...(await responseBodyProblems()));
    for (const [path, counts] of Object.entries(await floatingPromises())) {
      actual[path] = { ...actual[path], ...counts };
    }
  }
  let prior: Baseline | undefined;
  try {
    prior = JSON.parse(await readFile(baselinePath, "utf8"));
  } catch (error) {
    if (!initialize || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (initialize && prior) problems.push("baseline already exists; it cannot be reinitialized");
  if (problems.length) throw new Error(problems.join("\n"));
  if (initialize) await writeFile(baselinePath, sortedBaseline(actual));
  else if (update) await writeFile(baselinePath, sortedBaseline(lowerBaseline(actual, prior!)));
  else {
    const failures = compareBaseline(actual, prior!);
    if (failures.length) throw new Error(failures.join("\n"));
  }
  if (process.argv.includes("--report")) console.log(JSON.stringify(totalsByArea(actual), null, 2));
  else console.log(`failure signals: ${emitted.size} registered codes; discard ratchet holds`);
}

if (import.meta.main) {
  const baseAt = process.argv.indexOf("--base");
  if (baseAt >= 0) {
    const ref = process.argv[baseAt + 1];
    if (!ref || ref.startsWith("-")) throw new Error("--base requires a revision");
    const { compareAgainst } = await import("./failure-signals-diff.ts");
    const report = await compareAgainst(ref);
    console.log(JSON.stringify(report, null, 2));
    if (process.argv.includes("--enforce-approval") && report.approval_missing.length)
      process.exitCode = 1;
  } else await check();
}
