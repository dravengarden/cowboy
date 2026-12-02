import { readProviderSurfaceSource } from "./appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { loadingProgressKeyframes } from "./loadingProgress.ts";

const loadingSource = await readFile(new URL("./loadingProgress.ts", import.meta.url), "utf8");
const themeSource = await readFile(new URL("./theme.ts", import.meta.url), "utf8");
const providerSurfaceSource = await readProviderSurfaceSource();

test("loading spinner keyframes are hoisted once into MuiCssBaseline instead of per-instance root overrides", () => {
  for (const name of [
    "@keyframes cowboy-loading-rotate",
    "@keyframes cowboy-loading-dash",
    "@keyframes cowboy-starting-wave",
  ]) {
    assert(name in loadingProgressKeyframes);
  }
  assert(themeSource.includes("...loadingProgressKeyframes"));
  const rootStart = loadingSource.indexOf("styleOverrides:");
  assert(rootStart > 0);
  const rootBody = loadingSource.slice(rootStart);
  assertEquals(rootBody.includes("@keyframes cowboy-loading-rotate"), false);
  assertEquals(rootBody.includes("@keyframes cowboy-loading-dash"), false);
  assertEquals(rootBody.includes("@keyframes cowboy-starting-wave"), false);
});

test("ProviderActivity text shimmer uses a seamless non-repeating loop without remounting on phrase changes", () => {
  assertEquals(providerSurfaceSource.includes("background-position: -200% 0"), false);
  assert(providerSurfaceSource.includes('backgroundSize: "340% 100%"'));
  assert(providerSurfaceSource.includes('backgroundRepeat: "no-repeat"'));
  assertEquals(
    providerSurfaceSource.includes(
      'key={node.label.kind === "phrase_cycle" ? phraseIndex : undefined}',
    ),
    false,
  );
});
