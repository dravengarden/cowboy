import { test, expect } from "bun:test";
import { resolvedTheme, themeForAppearance } from "../themes/registry";
import { UI_RADIUS, UI_TOUCH_TARGET, serializeGuestTheme, uiTokenReferences } from "./designTokens";

test("legacy aliases and new semantic groups refer to the same CSS variables", () => {
  const tokens = uiTokenReferences("dark");
  expect(uiTokenReferences("dark")).toBe(tokens);
  expect(tokens.surface.canvas).toBe("var(--cb-surface-canvas)");
  expect(tokens.surface.hover).toBe(tokens.element.hover);
  expect(tokens.accent.main).toBe(tokens.accent.solid);
  expect(tokens.tones.error.fg).toBe(tokens.status.error.fg);
  expect(tokens.syntax.keyword).toBe("var(--cb-syntax-keyword)");
  expect(tokens.diff.added.gutter).toBe("var(--cb-diff-added-gutter)");
  expect(tokens.terminal.ansi.brightBlue).toBe("var(--cb-terminal-ansi-brightBlue)");
  expect(uiTokenReferences("light").surface).toEqual(tokens.surface);
});

test("guest theme receives concrete colours and geometry keeps ergonomic floors", () => {
  const theme = resolvedTheme(themeForAppearance("dark"));
  const guest = serializeGuestTheme(theme);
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
  expect(guest.canvas).toBe(theme.nested.surface.canvas);
  expect(Object.values(guest).some((value) => value.startsWith("var("))).toBe(false);
  expect(UI_TOUCH_TARGET.frequent).toBeGreaterThanOrEqual(44);
  expect(UI_TOUCH_TARGET.primary).toBeGreaterThanOrEqual(48);
  expect(UI_RADIUS.inset).toBe(4);
  expect(UI_RADIUS.control).toBe(6);
  expect(UI_RADIUS.panel).toBe(8);
  expect(UI_RADIUS.sheet).toBe(12);
});
