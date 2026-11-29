import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { createTheme } from "@mui/material/styles";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { thoughtCardSurfaceSx, thoughtLensGlobals } from "./thoughtSurface.ts";

const source = await readFile(new URL("./thoughtSurface.ts", import.meta.url), "utf8");
const themeSource = await readFile(new URL("./theme.ts", import.meta.url), "utf8");

test("thought lens globals hoist @property and @keyframes once into MuiCssBaseline and stay paint-only", () => {
  assert("@property --cowboy-lens-angle" in thoughtLensGlobals);
  assert("@keyframes cowboy-lens-orbit" in thoughtLensGlobals);
  assert(themeSource.includes("...thoughtLensGlobals"));

  const blocks = [...source.matchAll(/keyframes`([\s\S]*?)`/g)].map((m) => m[1] ?? "");
  assertEquals(blocks.length, 1);
  for (const frames of blocks) {
    for (const property of ["opacity", "transform", "filter", "will-change", "mask"]) {
      assertEquals(frames.includes(property), false);
    }
  }
  assertEquals(source.includes("maskImage"), false);
  assertEquals(source.includes("WebkitMask"), false);
  assertEquals(source.includes('"antigravity"'), false);
});

test("thought lens cards keep identical 1.5px border geometry across streaming and settled without layout shift", () => {
  for (const mode of ["light", "dark"] as const) {
    const theme = createTheme({ palette: { mode } });
    for (const levitate of [false, true]) {
      const active = thoughtCardSurfaceSx(true, theme, levitate);
      const settled = thoughtCardSurfaceSx(false, theme, levitate);

      assertEquals(active["border"], "1.5px solid transparent");
      assertEquals(settled["border"], "1.5px solid transparent");
      assertEquals(active["backgroundOrigin"], "border-box");
      assertEquals(settled["backgroundOrigin"], "border-box");
      assert(String(active["backgroundClip"]).endsWith("border-box"));
      assert(String(settled["backgroundClip"]).endsWith("border-box"));

      assert(
        String(active["backgroundImage"]).includes("conic-gradient(from var(--cowboy-lens-angle)"),
      );
      assert(String(active["animation"]).includes("cowboy-lens-orbit"));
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
        assertEquals(halo["backgroundSize"], "340% 100%");
        assertEquals(halo["backgroundRepeat"], "no-repeat");
        assert(String(halo["animation"]).includes("linear"));
      } else {
        assertEquals("&::after" in active, false);
      }
    }
  }
});
