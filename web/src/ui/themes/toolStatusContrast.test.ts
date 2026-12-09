import { expect, test } from "bun:test";
import { composite, contrastRatio, deltaE, formatColor, parseColor, srgbToOklch } from "./color";
import { THEMES } from "./registry";
import { resolveTheme } from "./resolve";

test("adverse tool cards have distinct full-shape tints and legible perimeters and text", () => {
  for (const def of THEMES) {
    const t = resolveTheme(def).nested;
    const error = t.status.error;
    const warning = t.status.warning;
    const label = def.id;
    const hue = (bg: string) => srgbToOklch(parseColor(bg)).h;
    const gap = Math.abs(hue(error.bg) - hue(warning.bg));
    expect(Math.min(gap, 360 - gap), label).toBeGreaterThanOrEqual(25);
    for (const state of [error, warning]) {
      // Opaque paint is used directly on the card, not a second mix of solid.
      expect(parseColor(state.bg).a, label).toBe(1);
      expect(deltaE(state.bg, t.surface.panel), label).toBeGreaterThanOrEqual(0.04);
      expect(contrastRatio(state.border, state.bg), label).toBeGreaterThanOrEqual(3);
      // Include the existing header hover/focus overlay. The status fg serves
      // both the filled glyph (3:1) and command summary (4.5:1).
      const backgrounds = [
        state.bg,
        ...[t.element.hover, t.accent.focusFill].map((overlay) =>
          formatColor(composite(parseColor(overlay), parseColor(state.bg))),
        ),
      ];
      for (const bg of backgrounds) {
        expect(contrastRatio(state.fg, bg), label).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.text.primary, bg), label).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});
