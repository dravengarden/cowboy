import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { files, parse, walk } from "./check-perf-antipatterns";

test("PERF-ST-03: every documented count contract has active tests and no orphan IDs", () => {
  const docs = readFileSync("docs/frontend-performance-budgets.md", "utf8");
  const contracts = new Map(
    [...docs.matchAll(/^\| `(PERF-CI-\d+)`.*$/gm)].map(([row, id]) => [
      id,
      [...row.matchAll(/`(web\/src\/[^ `]+\.test\.tsx?)`/g)].map((m) => m[1]),
    ]),
  );
  assert.ok(contracts.size > 0);
  const active = new Map<string, Set<string>>();
  for (const file of files().filter((p) => /\.test\.tsx?$/.test(p))) {
    const source = readFileSync(file, "utf8");
    if (!source.includes("PERF-CI-")) continue;
    const ast = parse(source, file);
    const skipped: any[] = [];
    walk(ast, (node) => {
      if (
        node.type === "CallExpression" &&
        node.callee.object?.name === "describe" &&
        ["skip", "todo"].includes(node.callee.property?.name)
      )
        skipped.push(node.range);
    });
    walk(ast, (node) => {
      if (node.type !== "CallExpression") return;
      const callee = node.callee;
      if (!["test", "it"].includes(callee.name ?? callee.object?.name)) return;
      const title = node.arguments[0]?.value;
      if (typeof title !== "string") return;
      for (const id of title.match(/PERF-CI-\d+/g) ?? []) {
        assert.ok(contracts.has(id), `${file}: orphan ${id}`);
        if (
          (callee.type === "Identifier" || callee.property?.name === "only") &&
          node.arguments.length >= 2 &&
          !skipped.some(([start, end]) => node.range[0] >= start && node.range[1] <= end)
        ) {
          if (!active.has(file)) active.set(file, new Set());
          active.get(file)!.add(id);
        }
      }
    });
  }
  for (const [id, paths] of contracts) {
    assert.ok(paths.length, id);
    for (const path of paths)
      assert.ok(active.get(path)?.has(id), `${id}: no active test in ${path}`);
  }
});
