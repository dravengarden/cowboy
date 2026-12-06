import type { PaletteOptions } from "@mui/material";
import { contrastRatio } from "./color";
import type { ResolvedTheme } from "./types";

/** MUI's colour-consuming internals need real sRGB values, not var() strings.
 * The CSS-vars ThemeProvider publishes their aliases for sx and components. */
export function muiPalette(theme: ResolvedTheme): PaletteOptions & {
  mode: ResolvedTheme["appearance"];
  primary: { main: string; light: string; dark: string; contrastText: string };
  secondary: { main: string; light: string; dark: string; contrastText: string };
  background: { default: string; paper: string };
  text: { primary: string; secondary: string; disabled: string };
  divider: string;
} {
  const t = theme.nested;
  const dark = theme.appearance === "dark";
  const primary = {
    main: t.accent.solid,
    light: dark ? t.accent.solidHover : t.accent.fg,
    dark: dark ? t.accent.fg : t.accent.solidHover,
    contrastText: t.accent.onSolid,
  };
  const status = (tone: typeof t.status.info) => ({
    main: tone.solid,
    light: dark ? tone.fg : tone.solid,
    dark: dark ? tone.solid : tone.fg,
    contrastText: tone.onSolid,
  });
  return {
    mode: theme.appearance,
    primary,
    secondary: { ...primary },
    error: status(t.status.error),
    warning: status(t.status.warning),
    info: status(t.status.info),
    success: status(t.status.success),
    background: { default: t.surface.canvas, paper: t.surface.panel },
    text: { primary: t.text.primary, secondary: t.text.secondary, disabled: t.text.disabled },
    divider: t.border.default,
    action: {
      active: t.text.secondary,
      hover: t.element.hover,
      hoverOpacity: dark ? 0.055 : 0.04,
      selected: t.element.selected,
      selectedOpacity: dark ? 0.16 : 0.1,
      disabled: t.text.disabled,
      disabledBackground: t.element.disabled,
      disabledOpacity: 0.6,
      focus: t.accent.focusFill,
      focusOpacity: dark ? 0.065 : 0.04,
      activatedOpacity: dark ? 0.075 : 0.06,
    },
    common: {
      black: dark ? t.surface.canvas : t.text.primary,
      white: dark ? t.text.primary : t.surface.panel,
    },
    grey: {
      50: dark ? t.text.primary : t.surface.canvas,
      100: dark ? t.text.secondary : t.surface.subtle,
      200: dark ? t.text.secondary : t.surface.panel,
      300: dark ? t.text.muted : t.text.muted,
      400: t.status.neutral.solid,
      500: t.status.neutral.fg,
      600: t.text.secondary,
      700: dark ? t.surface.elevated : t.text.secondary,
      800: dark ? t.surface.panel : t.text.primary,
      900: dark ? t.surface.canvas : t.text.primary,
      A100: t.surface.subtle,
      A200: t.text.muted,
      A400: t.text.secondary,
      A700: t.text.primary,
    },
    contrastThreshold: 4.5,
    getContrastText: (background) =>
      contrastRatio(t.text.primary, background) >= contrastRatio(t.text.inverse, background)
        ? t.text.primary
        : t.text.inverse,
  };
}
