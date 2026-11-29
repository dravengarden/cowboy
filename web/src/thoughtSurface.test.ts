import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { createTheme } from "@mui/material/styles";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { thoughtCardSurfaceSx, thoughtLoadingDotSx } from "./thoughtSurface.ts";

const source = await readFile(new URL("./thoughtSurface.ts", import.meta.url), "utf8");

test("thought surface animations stay strictly paint-only for iOS WebKit", () => {
  const blocks = [...source.matchAll(/keyframes`([\s\S]*?)`/g)].map((m) => m[1] ?? "");
  assert(blocks.length >= 2);
  for (const frames of blocks) {
    for (const property of ["opacity", "transform", "filter", "will-change"]) {
      assertEquals(frames.includes(property), false);
    }
  }
});

test("thought cards keep a soft blue surface when settled and show seamless loading motion while streaming", () => {
  for (const mode of ["light", "dark"] as const) {
    const theme = createTheme({ palette: { mode } });
    const active = thoughtCardSurfaceSx(true, theme);
    const settled = thoughtCardSurfaceSx(false, theme);

    assert(
      typeof settled["bgcolor"] === "string" && String(settled["bgcolor"]).includes("#3b82f6"),
    );
    assert(
      typeof settled["backgroundImage"] === "string" &&
        String(settled["backgroundImage"]).includes("linear-gradient"),
    );
    assertEquals("&::before" in settled, false);
    assertEquals("&::after" in settled, false);
    assertEquals("animation" in settled, false);
    assert(String(settled["transition"]).includes("background-color"));

    assert("&::before" in active);
    assert("&::after" in active);
    assert(active["bgcolor"] !== settled["bgcolor"]);
    assert(active["boxShadow"] !== settled["boxShadow"]);

    for (const pseudo of [active["&::before"], active["&::after"]] as Record<string, unknown>[]) {
      const sizePct = Number.parseFloat(String(pseudo["backgroundSize"]));
      const stopPcts = [...String(pseudo["backgroundImage"]).matchAll(/(\d+(?:\.\d+)?)%/g)].map(
        (m) => Number(m[1]),
      );
      const windowPct = 100 / (sizePct / 100);
      assert(
        stopPcts.length >= 2 && stopPcts[0]! > windowPct && stopPcts.at(-1)! < 100 - windowPct,
      );
      assert(String(pseudo["animation"]).includes("linear"));
    }

    const dot0 = thoughtLoadingDotSx(0, theme);
    const dot2 = thoughtLoadingDotSx(2, theme);
    assert(String(dot0["animation"]).includes("0ms"));
    assert(String(dot2["animation"]).includes("360ms"));
  }
});
