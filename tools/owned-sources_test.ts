import { test } from "bun:test";
import assert from "node:assert/strict";
import { rewriteSharedImports } from "../components/provider-runtime/owned-sources.ts";

test("parent-path imports outside the archive are refused", () => {
  for (const source of [
    'import { x } from "../outside.mjs";',
    "export * from '../outside.mjs';",
    'import "../outside.mjs";',
    'const m = await import("../outside.mjs");',
    'const m = require("../outside.cjs");',
  ]) {
    assert.throws(() => rewriteSharedImports(source, []), /imports outside its archive/);
  }
});

test("shared imports are rewritten and parent-path strings are not imports", () => {
  assert.equal(
    rewriteSharedImports('import { a } from "../../shared.mjs";', ["shared.mjs"]),
    'import { a } from "./shared.mjs";',
  );
  const check = 'if (!rel.startsWith("../") && rel !== "..") return rel;';
  assert.equal(rewriteSharedImports(check, []), check);
});
