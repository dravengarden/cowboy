import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { createTheme } from "@mui/material/styles";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { thoughtCardSurfaceSx, thoughtLensGlobals } from "./thoughtSurface.ts";

const source = await readFile(new URL("./thoughtSurface.ts", import.meta.url), "utf8");
const themeSource = await readFile(new URL("./theme.ts", import.meta.url), "utf8");

test("thought lens globals hoist both keyframes once into MuiCssBaseline and stay paint-only", () => {
  assert("@keyframes cowboy-lens-rim" in thoughtLensGlobals);
  assert("@keyframes cowboy-lens-aura" in thoughtLensGlobals);
  assert(themeSource.includes("...thoughtLensGlobals"));

  // No per-module Emotion keyframes or compositor-promoting properties in code.
  const codeOnly = source.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assertEquals(codeOnly.includes("keyframes`"), false);
  for (const property of ["opacity", "transform", "filter", "will-change", "maskImage", "WebkitMask"]) {
    assertEquals(codeOnly.includes(property), false);
  }
  assertEquals(codeOnly.includes("conic-gradient"), false);
  assertEquals(codeOnly.includes('"antigravity"'), false);
});

test("thought lens cards keep identical 1px border geometry across streaming and settled without top inset bar", () => {
  for (const mode of ["light", "dark"] as const) {
    const theme = createTheme({ palette: { mode } });
    for (const levitate of [false, true]) {
      const active = thoughtCardSurfaceSx(true, theme, levitate);
      const settled = thoughtCardSurfaceSx(false, theme, levitate);

      assertEquals(active["border"], "1px solid transparent");
      assert(String(settled["border"]).startsWith("1px solid rgba("));
      assertEquals(active["backgroundOrigin"], "padding-box, border-box");
      assertEquals(active["backgroundClip"], "padding-box, border-box");
      assertEquals(active["backgroundSize"], "100% 100%, 200% 100%");
      assertEquals(active["backgroundRepeat"], "no-repeat, repeat-x");

      // Never stack an inset top highlight shadow on top of the border.
      assertEquals(String(active["boxShadow"]).includes("inset"), false);
      assertEquals(String(settled["boxShadow"]).includes("inset"), false);

      assert(String(active["animation"]).includes("cowboy-lens-rim"));
      assert(String(active["animation"]).includes("linear"));
      assertEquals("animation" in settled, false);
      assertEquals("&::before" in active, false);
      assertEquals("&::before" in settled, false);
      assertEquals("&::after" in settled, false);
      assert(active["boxShadow"] !== settled["boxShadow"]);
      assert(String(settled["transition"]).includes("box-shadow"));

      if (levitate) {
        assert("&::after" in active);
        const halo = active["&::after"] as Record<string, unknown>;
        assertEquals(halo["backgroundSize"], "200% 100%");
        assertEquals(halo["backgroundRepeat"], "repeat-x");
        assert(String(halo["animation"]).includes("cowboy-lens-aura"));
        assert(String(halo["animation"]).includes("linear"));
      } else {
        assertEquals("&::after" in active, false);
      }
    }
  }
});
