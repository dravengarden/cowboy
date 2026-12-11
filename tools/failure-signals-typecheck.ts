import type { Baseline } from "./failure-signals-scan.ts";
import { production } from "./failure-signals-scan.ts";
import { Command } from "./lib/command.ts";

interface Diagnostic {
  code: string;
  filename: string;
  severity: string;
}

/** A real type-aware pass, kept separate from the dependency-free Nix
 * structure check. Never reinterpret a failed tool invocation as zero debt. */
export async function floatingPromises(): Promise<Baseline> {
  const result = await new Command("bun", {
    args: [
      "x",
      "--no-install",
      "oxlint",
      "--type-aware",
      "-c",
      "../tools/failure-signals-oxlint.json",
      "--format",
      "json",
      "src",
    ],
    cwd: "web",
  }).output();
  const raw = JSON.parse(new TextDecoder().decode(result.stdout)) as {
    diagnostics?: Diagnostic[];
    number_of_files?: number;
  };
  if (!result.success || !raw.number_of_files || !Array.isArray(raw.diagnostics)) {
    throw new Error("type-aware failure-signal scan did not finish");
  }
  const baseline: Baseline = {};
  for (const diagnostic of raw.diagnostics) {
    if (diagnostic.code !== "typescript(no-floating-promises)") continue;
    const path = `web/${diagnostic.filename}`;
    if (!production(path)) continue;
    const counts = (baseline[path] ??= {});
    counts.floating_promise = (counts.floating_promise ?? 0) + 1;
  }
  return baseline;
}
