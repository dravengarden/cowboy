import { test, expect } from "bun:test";
import { contrastRatio, deltaE, parseColor, srgbToOklch } from "./color";
import { MATRIX_DARK, MATRIX_LIGHT } from "./matrixTheme";
import { LILAC_GARDEN_DARK } from "./lilacGarden";
import { THEMES } from "./registry";
import { checkContrast, resolveTheme, TOKEN_KEYS } from "./resolve";

// Allowlist is intentionally empty. For a community exception, record the
// exact fg/bg/surface, measured ratio and rationale here; never waive a theme.
test("every registered theme has every token, deterministically, and passes the contrast matrix", () => {
  expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(THEMES.length);
  expect(new Set(TOKEN_KEYS).size).toBe(TOKEN_KEYS.length);
  for (const def of THEMES) {
    const theme = resolveTheme(def);
    expect(Object.keys(theme.tokens).sort()).toEqual([...TOKEN_KEYS].sort());
    expect(resolveTheme(def)).toEqual(theme);
    for (const key of TOKEN_KEYS) {
      const nested = key
        .split(".")
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], theme.nested);
      expect(nested).toBe(theme.tokens[key]);
      if (!key.startsWith("shadow.")) expect(() => parseColor(theme.tokens[key])).not.toThrow();
    }
    expect(checkContrast(theme), def.id).toEqual([]);
    const { grid: _grid, axis: _axis, ...chart } = theme.nested.chart;
    const series = Object.values(chart);
    for (let i = 1; i < series.length; i++) {
      for (const prev of series.slice(0, i))
        expect(deltaE(prev, series[i]!)).toBeGreaterThanOrEqual(0.055);
    }
  }
});

test("overrides apply last to both views and the matrix validates the override", () => {
  const theme = resolveTheme({
    ...MATRIX_DARK,
    overrides: {
      "syntax.keyword": "#000000",
      "surface.subtle": "#1a1a22",
      "shadow.panel": "none",
    },
  });
  expect(theme.nested.syntax.keyword).toBe("#000000");
  expect(theme.tokens["surface.subtle"]).toBe("#1a1a22");
  expect(theme.nested.shadow.panel).toBe("none");
  expect(checkContrast(theme)).toContainEqual(
    expect.objectContaining({ fg: "syntax.keyword", bg: "editor.background", min: 4.5 }),
  );
});

test("accent text is measured on its own composited tint (D-03)", () => {
  // Built-in themes derive exactly as before; a too-dim override is caught.
  for (const def of THEMES) {
    const theme = resolveTheme(def);
    expect(
      checkContrast(theme).filter((v) => v.fg === "accent.fg" || v.fg === "keycap.activeFg"),
      def.id,
    ).toEqual([]);
  }
  const dim = resolveTheme({
    ...MATRIX_DARK,
    overrides: { "accent.fg": "#286e54", "keycap.activeFg": "#286e54" },
  });
  expect(checkContrast(dim)).toContainEqual(
    expect.objectContaining({ fg: "accent.fg", bg: "accent.bg", surface: "surface.panel" }),
  );
  expect(checkContrast(dim)).toContainEqual(
    expect.objectContaining({ fg: "keycap.activeFg", bg: "keycap.activeBg" }),
  );
  expect(resolveTheme(MATRIX_DARK).tokens["accent.fg"]).toBe("#3ccf8a");
  expect(resolveTheme(MATRIX_LIGHT).tokens["accent.fg"]).toBe("#0a6f47");
  expect(resolveTheme(LILAC_GARDEN_DARK).tokens["accent.fg"]).toBe("#b99af3");
});

test("every theme resolves a legible, muted accent-family thought palette", () => {
  for (const def of THEMES) {
    const theme = resolveTheme(def);
    const t = theme.nested.thought;
    expect(t.solid, def.id).toBe(def.palette.thought);
    // Same hue family, visibly differentiated by reduced chroma and lightness.
    const accent = srgbToOklch(parseColor(theme.nested.accent.solid));
    const thought = srgbToOklch(parseColor(t.solid));
    expect(thought.c, def.id).toBeGreaterThan(0.03);
    expect(thought.c, def.id).toBeLessThan(accent.c);
    for (const paint of [t.solid, t.fg, t.shimmer, t.streamingBg, t.settledBg]) {
      const hue = srgbToOklch(parseColor(paint)).h;
      const gap = Math.abs(hue - accent.h);
      expect(Math.min(gap, 360 - gap), def.id).toBeLessThanOrEqual(25);
    }
    expect(deltaE(t.solid, def.palette.accent), def.id).toBeGreaterThanOrEqual(0.06);
    for (const fill of [t.streamingBg, t.settledBg]) {
      expect(parseColor(fill).a, def.id).toBe(1);
      expect(deltaE(fill, theme.nested.surface.panel), def.id).toBeGreaterThanOrEqual(0.025);
    }
    for (const surface of [def.palette.panel, def.palette.elevated]) {
      expect(contrastRatio(t.fg, surface), def.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.shimmer, surface), def.id).toBeGreaterThanOrEqual(4.5);
    }
    expect(parseColor(t.bg).a, def.id).toBeLessThan(0.2);
    expect(
      checkContrast(theme).filter((v) => v.fg.startsWith("thought.")),
      def.id,
    ).toEqual([]);
  }
  const dim = resolveTheme({ ...MATRIX_DARK, overrides: { "thought.fg": "#1e3a36" } });
  expect(checkContrast(dim)).toContainEqual(
    expect.objectContaining({ fg: "thought.fg", bg: "thought.bg", surface: "surface.panel" }),
  );
});
