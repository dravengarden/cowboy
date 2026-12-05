import { useTheme } from "@mui/material";
import { useMemo } from "react";
import {
  resolveCowboyUiTokens,
  type CowboyUiTokens,
} from "../tokens/designTokens";

/**
 * Memoized L1 bridge turning Cowboy's live MUI theme (any of the 50 Curlseal
 * palettes in dark or light mode) into structured `CowboyUiTokens`.
 */
export function useUiTokens(): CowboyUiTokens {
  const theme = useTheme();
  const mode = theme.palette.mode;
  const canvas = theme.palette.background.default;
  const paper = theme.palette.background.paper;
  const primary = theme.palette.primary.main;
  const secondary = theme.palette.secondary.main;
  const primaryContrastText = theme.palette.primary.contrastText;
  const textPrimary = theme.palette.text.primary;
  const textSecondary = theme.palette.text.secondary;

  return useMemo(
    () =>
      resolveCowboyUiTokens({
        mode,
        canvas,
        paper,
        primary,
        secondary,
        primaryContrastText,
        textPrimary,
        textSecondary,
      }),
    [mode, canvas, paper, primary, secondary, primaryContrastText, textPrimary, textSecondary],
  );
}
