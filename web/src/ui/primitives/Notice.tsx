import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { UI_ICON, UI_RADIUS, type UiTone, uiSize, UI_TYPE, UI_WEIGHT } from "../tokens/designTokens";
import { FirstLineGlyph } from "./FirstLineGlyph";
import { StatusDot } from "./StatusBadge";
import { useUiTokens } from "./useUiTokens";

export interface NoticeProps {
  tone?: Exclude<UiTone, "accent"> | undefined;
  title?: string | undefined;
  children: ReactNode;
  icon?: ReactNode | undefined;
  action?: ReactNode | undefined;
  compact?: boolean | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Calm, single-border semantic notice used for connection banners, stale
 * authority warnings, offline hints, and empty-state explanations.
 */
export function Notice({
  tone = "info",
  title,
  children,
  icon,
  action,
  compact = false,
  sx,
}: NoticeProps): React.JSX.Element {
  const tokens = useUiTokens();
  const palette = tokens.tones[tone];

  // Tone lives in a whole-surface tint, a full hairline ring and the leading
  // glyph — never in an edge stripe (design language: no left-border accents).
  const urgent = tone === "error" || tone === "warning";
  const tintBg = `color-mix(in oklch, ${tokens.surface.panel} ${urgent ? 90 : 94}%, ${palette.solid})`;

  return (
    <Box
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
      data-ui-notice={tone}
      sx={[
        {
          display: "flex",
          alignItems: compact ? "center" : "flex-start",
          gap: uiSize(8),
          px: compact ? uiSize(10) : uiSize(12),
          py: compact ? uiSize(6) : uiSize(9),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tintBg,
          border: `1px solid ${urgent ? palette.border : `color-mix(in oklch, ${tokens.border.subtle} 60%, ${palette.solid})`}`,
          color: tokens.text.primary,
          minWidth: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <FirstLineGlyph
        linePx={11.5}
        lineHeight={1.45}
        sx={{ color: palette.fg, "& .MuiSvgIcon-root": { fontSize: UI_ICON.sm } }}
      >
        {icon ?? <StatusDot tone={tone} size={6} />}
      </FirstLineGlyph>
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" }}>
        {title ? (
          <Box
            component="span"
            sx={{
              fontSize: UI_TYPE.md,
              lineHeight: 1.45,
              fontWeight: UI_WEIGHT.strong,
              color: tokens.text.primary,
            }}
          >
            {title}
          </Box>
        ) : null}
        <Box
          component="span"
          sx={{ fontSize: UI_TYPE.md, color: tokens.text.secondary, lineHeight: 1.45 }}
        >
          {children}
        </Box>
      </Box>
      {action ? <Box sx={{ flexShrink: 0 }}>{action}</Box> : null}
    </Box>
  );
}
