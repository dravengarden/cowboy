// Bundled into the immutable Controller package. Never loaded from the review root.
import { compareAgainst } from "./failure-signals-diff.ts";

if (import.meta.main) {
  const ref = process.argv[2];
  if (!ref || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(ref)) throw new Error("invalid review base");
  const root = process.argv[3];
  if (!root || process.argv.length !== 4) throw new Error("invalid review root");
  const report = await compareAgainst(ref, root);
  // Routing receipts need a count and bounded categories, never source text.
  console.log(
    JSON.stringify({
      reduction_count: report.reductions.length,
      kinds: [...new Set(report.reductions.map((row) => row.kind))].sort(),
    }),
  );
}
