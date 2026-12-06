import { describe, expect, test } from "bun:test";
import { appearancePalette, colorContrast } from "../../appearanceThemes";
import { CURATED_ACCENT_THEMES, DEFAULT_ACCENT_THEME_ID } from "./accentThemes";
import {
  resolveCowboyUiTokens,
  serializeGuestTheme,
  UI_RADIUS,
  UI_TOUCH_TARGET,
} from "./designTokens";

describe("web/src/ui/tokens/designTokens", () => {
  test("derives distinct tonal surface steps in both dark and light modes", () => {
    for (const dark of [true, false]) {
      const palette = appearancePalette("curlseal-026", dark);
      const tokens = resolveCowboyUiTokens({
        mode: palette.mode,
        canvas: palette.background.default,
        paper: palette.background.paper,
        primary: palette.primary.main,
        secondary: palette.secondary.main,
        primaryContrastText: palette.primary.contrastText,
        textPrimary: palette.text.primary,
        textSecondary: palette.text.secondary,
      });

      expect(tokens.surface.canvas).not.toBe(tokens.surface.subtle);
      expect(tokens.surface.subtle).not.toBe(tokens.surface.elevated);
      expect(tokens.border.focus).toContain("color-mix");
      expect(tokens.tones.error.solid).not.toBe(tokens.tones.success.solid);
    }
  });

  test("accent-only Curlseal switching keeps semantic status tones invariant", () => {
    const lilac = appearancePalette("curlseal-026", true);
    const ember = appearancePalette("curlseal-042", true);
    const tA = resolveCowboyUiTokens({
      mode: "dark",
      canvas: lilac.background.default,
      paper: lilac.background.paper,
      primary: lilac.primary.main,
      secondary: lilac.secondary.main,
      primaryContrastText: lilac.primary.contrastText,
      textPrimary: lilac.text.primary,
      textSecondary: lilac.text.secondary,
    });
    const tB = resolveCowboyUiTokens({
      mode: "dark",
      canvas: ember.background.default,
      paper: ember.background.paper,
      primary: ember.primary.main,
      secondary: ember.secondary.main,
      primaryContrastText: ember.primary.contrastText,
      textPrimary: ember.text.primary,
      textSecondary: ember.text.secondary,
    });

    expect(tA.accent.main).not.toBe(tB.accent.main);
    expect(tA.tones.error).toEqual(tB.tones.error);
    expect(tA.tones.warning).toEqual(tB.tones.warning);
    expect(tA.tones.success).toEqual(tB.tones.success);
    expect(tA.tones.info).toEqual(tB.tones.info);
  });

  test("serializes a minimal plain-JSON guest theme and preserves ergonomic floors", () => {
    const palette = appearancePalette("curlseal-026", true);
    const tokens = resolveCowboyUiTokens({
      mode: "dark",
      canvas: palette.background.default,
      paper: palette.background.paper,
      primary: palette.primary.main,
      secondary: palette.secondary.main,
      primaryContrastText: palette.primary.contrastText,
      textPrimary: palette.text.primary,
      textSecondary: palette.text.secondary,
    });
    const guest = serializeGuestTheme(tokens);
    expect(Object.keys(guest).sort()).toEqual([
      "accent",
      "border",
      "canvas",
      "error",
      "info",
      "mode",
      "panel",
      "success",
      "text",
      "textMuted",
      "warning",
    ]);
    expect(UI_TOUCH_TARGET.frequent).toBeGreaterThanOrEqual(44);
    expect(UI_TOUCH_TARGET.primary).toBeGreaterThanOrEqual(48);
    expect(UI_RADIUS.inset).toBe(4);
    expect(UI_RADIUS.control).toBe(6);
    expect(UI_RADIUS.panel).toBe(8);
    expect(UI_RADIUS.sheet).toBe(12);
  });

  test("curated community accent themes default to Lilac Flow and keep readable contrast", () => {
    expect(CURATED_ACCENT_THEMES.length).toBe(12);
    expect(CURATED_ACCENT_THEMES[0]?.id).toBe(DEFAULT_ACCENT_THEME_ID);
    expect(CURATED_ACCENT_THEMES[0]?.isDefault).toBe(true);
    const seenDark = new Set<string>();
    for (const preset of CURATED_ACCENT_THEMES) {
      for (const dark of [true, false]) {
        const pal = appearancePalette(preset.id, dark);
        expect(colorContrast(pal.primary.main, pal.background.paper)).toBeGreaterThanOrEqual(4.5);
        if (dark) seenDark.add(pal.primary.main);
      }
    }
    expect(seenDark.size).toBe(CURATED_ACCENT_THEMES.length);
  });
});
