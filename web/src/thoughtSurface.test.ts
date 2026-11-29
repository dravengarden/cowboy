import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { createTheme } from "@mui/material/styles";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { thoughtCardSurfaceSx, thoughtLensGlobals } from "./thoughtSurface.ts";

const source = await readFile(new URL("./thoughtSurface.ts", import.meta.url), "utf8");
const themeSource = await readFile(new URL("./theme.ts", import.meta.url), "utf8");

test("thought surface hoists its sweep keyframe once into MuiCssBaseline and stays paint-only", () => {
  assert("@keyframes cowboy-thought-sweep" in thoughtLensGlobals);
  assert(themeSource.includes("...thoughtLensGlobals"));

  const codeOnly = source.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assertEquals(codeOnly.includes("keyframes`"), false);
  for (const property of ["opacity", "transform", "filter", "will-change", "maskImage", "WebkitMask"]) {
    assertEquals(codeOnly.includes(property), false);
  }
  assertEquals(codeOnly.includes('"antigravity"'), false);
});

test("thought cards stay borderless with original blue tint and tool-matched silk loading", () => {
  for (const mode of ["light", "dark"] as const) {
    const theme = createTheme({ palette: { mode } });
    for (const levitate of [false, true]) {
      const active = thoughtCardSurfaceSx(true, theme, levitate);
      const settled = thoughtCardSurfaceSx(false, theme, levitate);

      assertEquals(active["border"], "none");
      assertEquals(settled["border"], "none");
      assert(String(active["bgcolor"]).includes("#3b82f6"));
      assert(String(settled["bgcolor"]).includes("#3b82f6"));
      assertEquals("&::before" in active, false);
      assertEquals("&::before" in settled, false);
      assertEquals("&::after" in settled, false);
      assert("&::after" in active);

      const sheen = active["&::after"] as Record<string, unknown>;
      assertEquals(sheen["backgroundSize"], "340% 100%");
      assertEquals(sheen["backgroundRepeat"], "no-repeat");
      assert(String(sheen["animation"]).includes("cowboy-thought-sweep"));
      assert(String(sheen["animation"]).includes("linear"));
      assert(active["boxShadow"] !== settled["boxShadow"]);
      assert(String(settled["transition"]).includes("box-shadow"));
    }
  }
});
