import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { UI_FONT_FAMILY, UI_ICON, UI_RADIUS, type UiTone, uiSize, UI_TYPE, UI_WEIGHT } from "../tokens/designTokens";
import { useUiTokens } from "../primitives/useUiTokens";

export interface ChromeBarProps {
  edge?: "top" | "bottom" | undefined;
  height?: number | undefined;
  leading?: ReactNode | undefined;
  center?: ReactNode | undefined;
  trailing?: ReactNode | undefined;
  /**
   * Which side gives way when the bar is tight. `leading` (default) suits tab
   * strips; a status bar keeps its mode segments whole and lets trailing
   * telemetry shed detail instead (`trailing`).
   */
  yieldSide?: "leading" | "trailing" | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Toggleable top/bottom shell bar owned by Cowboy Core (T1 strip host,
 * session command strip, or Vim status bar).
 */
export function ChromeBar({
  edge = "top",
  height = 34,
  leading,
  center,
  trailing,
  yieldSide = "leading",
  sx,
}: ChromeBarProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Box
      data-ui-chrome-bar={edge}
      sx={[
        {
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(8),
          height: uiSize(height),
          minHeight: uiSize(height),
          px: uiSize(10),
          bgcolor: tokens.surface.subtle,
          color: tokens.text.secondary,
          borderBottom: edge === "top" ? `1px solid ${tokens.border.subtle}` : "none",
          borderTop: edge === "bottom" ? `1px solid ${tokens.border.subtle}` : "none",
          boxSizing: "border-box",
          flexShrink: 0,
          minWidth: 0,
          overflow: "hidden",
          userSelect: "none",
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(6),
          minWidth: 0,
          flex: yieldSide === "leading" ? 1 : "1 0 auto",
          overflow: "hidden",
        }}
      >
        {leading}
      </Box>
      {center ? (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            minWidth: 0,
            flex: 1,
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          {center}
        </Box>
      ) : null}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: uiSize(8),
          minWidth: 0,
          flexShrink: yieldSide === "trailing" ? 1 : 0,
          overflow: yieldSide === "trailing" ? "hidden" : undefined,
        }}
      >
        {trailing}
      </Box>
    </Box>
  );
}

export interface StatusSegmentProps {
  label: string;
  tone?: UiTone | undefined;
  solid?: boolean | undefined;
  mono?: boolean | undefined;
  icon?: ReactNode | undefined;
}

export function StatusSegment({
  label,
  tone = "neutral",
  solid = false,
  mono = true,
  icon,
}: StatusSegmentProps): React.JSX.Element {
  const tokens = useUiTokens();
  const palette = tokens.tones[tone];

  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(5),
        height: uiSize(18),
        px: solid ? uiSize(7) : uiSize(4),
        borderRadius: `${String(UI_RADIUS.tail + 1)}px`,
        bgcolor: solid ? palette.bg : "transparent",
        border: solid ? `1px solid ${palette.border}` : "none",
        color: solid || tone !== "neutral" ? palette.fg : tokens.text.secondary,
        fontFamily: mono ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.sm,
        fontWeight: solid ? UI_WEIGHT.strong : UI_WEIGHT.medium,
        letterSpacing: solid ? "0.05em" : "0.01em",
        lineHeight: 1,
        whiteSpace: "nowrap",
      }}
    >
      {icon ? (
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            fontSize: UI_ICON.sm,
            lineHeight: 0,
            flexShrink: 0,
            "& .MuiSvgIcon-root": { fontSize: "inherit" },
          }}
        >
          {icon}
        </Box>
      ) : null}
      <span>{label}</span>
    </Box>
  );
}
