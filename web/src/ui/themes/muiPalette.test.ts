import { test, expect } from "bun:test";
import { createCowboyTheme } from "../../theme";
import { THEMES, resolvedTheme } from "./registry";
import { providerMarkNeedsPlate } from "../../providerSurface/ProviderMarks";

test("MUI concrete colours and CSS aliases consume the same complete theme", () => {
  for (const def of THEMES) {
    const resolved = resolvedTheme(def);
    const t = resolved.nested;
    const theme = createCowboyTheme(resolved);
    expect(theme.cowboyThemeId).toBe(def.id);
    expect(theme.palette.mode).toBe(def.appearance);
    expect(theme.palette.background.default).toBe(t.surface.canvas);
    expect(theme.palette.text.primary).toBe(t.text.primary);
    expect(theme.palette.primary.main).toBe(t.accent.solid);
    expect(theme.palette.primary.contrastText).toBe(t.accent.onSolid);
    expect(theme.palette.success.main).toBe(t.status.success.solid);
    expect(theme.palette.divider).toBe(t.border.default);
    expect(theme.palette.action.selected).toBe(t.element.selected);
    expect(theme.vars?.palette.background.default).toContain("var(--");
  }
});

test("a fixed provider mark gets a plate instead of changing its pigment", () => {
  expect(providerMarkNeedsPlate("#19191b", "#101014")).toBe(true);
  expect(providerMarkNeedsPlate("#19191b", "#ffffff")).toBe(false);
});
