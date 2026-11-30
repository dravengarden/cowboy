// A fixed-mode Cowboy theme for surfaces that do not follow the persisted
// appearance choice: scenes, fixtures and embedded previews. The product root
// keeps `useThemeMode` (persistence, OS resolution, status-bar colour); both
// build the same theme object through `createCowboyTheme`.

import { type ReactNode, useMemo } from "react";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { DEFAULT_APP_ICON } from "./appIcons";
import { appearancePalette } from "./appearanceThemes";
import { createCowboyTheme } from "./theme";

export interface CowboyThemeProviderProps {
  /** The resolved appearance; no system follow and no persistence. */
  mode: "light" | "dark";
  /** Appearance style (app icon id); defaults to the product default. */
  appearance?: string | undefined;
  /** Root font size in px; defaults to the OS UI size the product uses. */
  baseFontSize?: number | undefined;
  children: ReactNode;
}

/**
 * The real Cowboy MUI theme for one fixed appearance, with the product's
 * `CssBaseline`.
 * @ux-role provider
 * @ux-usage Wrap scenes and fixtures in it with the review theme; the product
 * root keeps useThemeMode.
 * @ux-status stable
 */
export function CowboyThemeProvider({
  mode,
  appearance,
  baseFontSize,
  children,
}: CowboyThemeProviderProps): React.JSX.Element {
  const theme = useMemo(
    () =>
      createCowboyTheme(
        appearancePalette(appearance ?? DEFAULT_APP_ICON, mode === "dark"),
        ...(baseFontSize === undefined ? [] : [baseFontSize]),
      ),
    [appearance, baseFontSize, mode],
  );
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}
