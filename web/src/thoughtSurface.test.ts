import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { createTheme } from "@mui/material/styles";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { thoughtCardSurfaceSx } from "./thoughtSurface.ts";

const source = await readFile(new URL("./thoughtSurface.ts", import.meta.url), "utf8");
const glyphSource = await readFile(new URL("./LevitateThoughtGlyph.tsx", import.meta.url), "utf8");

test("thought surface and levitation glyph animations stay strictly paint-only for iOS WebKit", () => {
  const surfaceBlocks = [...source.matchAll(/keyframes`([\s\S]*?)`/g)].map((m) => m[1] ?? "");
  assertEquals(surfaceBlocks.length, 2);
  for (const frames of surfaceBlocks) {
    for (const property of ["opacity", "transform", "filter", "will-change"]) {
      assertEquals(frames.includes(property), false);
    }
  }
  const glyphBlocks = [...glyphSource.matchAll(/keyframes`([\s\S]*?)`/g)].map((m) => m[1] ?? "");
  assertEquals(glyphBlocks.length, 1);
  assert(glyphBlocks[0]!.includes("stroke-dashoffset"));
  for (const property of ["opacity", "transform", "filter", "will-change"]) {
    assertEquals(glyphBlocks[0]!.includes(property), false);
  }
  // Never hardcode provider IDs in thought glyph logic.
  assertEquals(glyphSource.includes('"antigravity"'), false);
});

test("thought cards keep a soft blue surface when settled and show seamless sheen while streaming", () => {
  for (const mode of ["light", "dark"] as const) {
    const theme = createTheme({ palette: { mode } });
    for (const levitate of [false, true]) {
      const active = thoughtCardSurfaceSx(true, theme, levitate);
      const settled = thoughtCardSurfaceSx(false, theme, levitate);

      assert(typeof settled["bgcolor"] === "string");
      assert(
        typeof settled["backgroundImage"] === "string" &&
          String(settled["backgroundImage"]).includes("linear-gradient"),
      );
      assertEquals("&::before" in settled, false);
      assertEquals("&::after" in settled, false);
      assertEquals("animation" in settled, false);
      assert(String(settled["transition"]).includes("background-color"));

      assertEquals("&::before" in active, false);
      assert("&::after" in active);
      assert(active["bgcolor"] !== settled["bgcolor"]);
      assert(active["boxShadow"] !== settled["boxShadow"]);

      const sheen = active["&::after"] as Record<string, unknown>;
      const bgSize = String(sheen["backgroundSize"]);
      const sizePct = levitate
        ? Number.parseFloat(bgSize.split(/\s+/)[1] ?? "")
        : Number.parseFloat(bgSize);
      const stopPcts = [...String(sheen["backgroundImage"]).matchAll(/(\d+(?:\.\d+)?)%/g)].map(
        (m) => Number(m[1]),
      );
      const windowPct = 100 / (sizePct / 100);
      assert(
        stopPcts.length >= 2 && stopPcts[0]! > windowPct && stopPcts.at(-1)! < 100 - windowPct,
      );
      assert(String(sheen["animation"]).includes("linear"));
    }
  }
});
