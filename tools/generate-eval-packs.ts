import { writeFile } from "node:fs/promises";
import cache from "../evals/packs/evals-cache.ts";
import mcp from "../evals/packs/evals-mcp.ts";
import tools from "../evals/packs/evals-tools.ts";

const args = process.argv.slice(2);
const check = args[0] === "--check";
if (args.length !== Number(check)) {
  throw new Error("usage: bun tools/generate-eval-packs.ts [--check]");
}

const packs = { "evals-cache": cache, "evals-mcp": mcp, "evals-tools": tools };
for (const [id, pack] of Object.entries(packs)) {
  const path = new URL(`../plugins/${id}/pack.json`, import.meta.url);
  const expected = `${JSON.stringify(pack, null, 2)}\n`;
  if (check) {
    const file = Bun.file(path);
    if (!(await file.exists()) || (await file.text()) !== expected) {
      console.error(`plugins/${id}/pack.json is stale. Run bun tools/generate-eval-packs.ts.`);
      process.exitCode = 1;
    }
  } else {
    await writeFile(path, expected);
  }
}
