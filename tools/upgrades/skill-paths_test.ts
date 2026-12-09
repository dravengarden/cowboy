import { test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { assertEquals } from "../test-assert.ts";

test("every repository path in the built-in upgrade skill exists", () => {
  const root = new URL("../../", import.meta.url);
  const markdown = readFileSync(
    new URL("src/cowboy_skills_catalog/upgrade/SKILL.md", root),
    "utf8",
  );
  const paths = [
    ...markdown.matchAll(
      /(?:^|[\s`(])((?:docs|tools|src|components|plugins|models|web|\.agents|third_party)\/[\w./-]+)(?=[\s`),;:]|$)/gmu,
    ),
  ].map((match) => match[1]);
  assertEquals(paths.includes("docs/upgrades/README.md"), true);
  for (const path of paths) {
    assertEquals(existsSync(new URL(path, root)), true, path);
  }
});
