import { Glob } from "bun";
import { test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertEquals } from "../../tools/test-assert";

test("web_marker_literals_are_owned_by_contextBoundaries", () => {
  const root = import.meta.dir;
  const offenders = [...new Glob("**/*.{ts,tsx,js,jsx}").scanSync(root)]
    .filter((file) =>
      file !== "contextBoundaries.ts" &&
      !/\.(test|spec|isolated)\.[jt]sx?$/.test(file) &&
      !file.endsWith("BrowserConformance.tsx"))
    .filter((file) =>
      /["'`](context_cleared|context_rolled_over|agent_switched)["'`]/.test(
        readFileSync(join(root, file), "utf8"),
      ))
    .sort();
  assertEquals(offenders, []);
});
