import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertStringIncludes } from "../../tools/test-assert.ts";
import { readComposerSource } from "./appSource.test.ts";

const composerSource = await readComposerSource();
const composerSurfaceSource = await readFile(
  new URL("./mobileComposerSurface.ts", import.meta.url), "utf8",
);

test("mobile pending and composer surfaces consume the active light or dark theme", () => {
  assertStringIncludes(composerSource, "mobileFocusedComposerSurfaceSx");
  assert(
    composerSurfaceSource.includes("return theme.palette.background.paper;"),
  );
  assertStringIncludes(composerSource, 'borderColor: "divider"');
  assertStringIncludes(composerSource, 'backgroundImage: "none"');
});
