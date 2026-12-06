import React, { createContext, useContext, useEffect, useMemo } from "react";
import { CssBaseline, ThemeProvider, useTheme } from "@mui/material";
import { createCowboyTheme } from "@cowboy/web/theme";
import {
  activeTheme,
  applyThemeToDocument,
  useThemePreview,
  useThemeSettings,
} from "@cowboy/web/ui";

/**
 * The host appearance that "System" resolves to. In the app that is the OS
 * (`prefers-color-scheme`); in Storybook/Canvas it is the review toolbar's
 * appearance, which `CockpitThemeStage` provides. `null` = read the OS.
 */
const HostAppearanceContext = createContext<"dark" | "light" | null>(null);

export function useHostAppearance(): "dark" | "light" {
  const host = useContext(HostAppearanceContext);
  if (host) return host;
  return globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Paints the cockpit from the theme runtime, as the production root does.
 * The Storybook/Canvas appearance (the decorator's mode) stands in for the
 * OS appearance, so "System" follows the review toolbar while the Dark and
 * Light slots, a pinned Mode and the picker's live preview (L60) all apply.
 * With default settings this resolves to exactly what the decorator paints.
 */
export function CockpitThemeStage({
  baseFontSize = 13,
  children,
}: {
  baseFontSize?: number;
  children: React.ReactNode;
}): React.JSX.Element {
  const outer = useTheme();
  const settings = useThemeSettings();
  const preview = useThemePreview();
  const resolved = activeTheme(settings, outer.palette.mode, preview);
  const theme = useMemo(() => createCowboyTheme(resolved, baseFontSize), [resolved, baseFontSize]);
  // Passive effect: runs after the decorator's layout effect, so it wins.
  useEffect(() => applyThemeToDocument(resolved), [resolved]);
  return (
    <HostAppearanceContext.Provider value={outer.palette.mode}>
      <ThemeProvider theme={theme} storageManager={null}>
        <CssBaseline enableColorScheme />
        {children}
      </ThemeProvider>
    </HostAppearanceContext.Provider>
  );
}
