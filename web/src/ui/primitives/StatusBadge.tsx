import { Box, ButtonBase, keyframes, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import {
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  type UiTone,
  uiSize,
  UI_TYPE,
} from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

const spinKeyframes = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`;

const pulseKeyframes = keyframes`
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.84); }
`;

export interface StatusDotProps {
  tone?: UiTone | undefined;
  pulse?: boolean | undefined;
  size?: number | undefined;
  label?: string | undefined;
}

export function StatusDot({
  tone = "neutral",
  pulse = false,
  size = 7,
  label,
}: StatusDotProps): React.JSX.Element {
  const tokens = useUiTokens();
  const color = tokens.tones[tone].solid;
  return (
    <Box
      component="span"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      sx={{
        display: "inline-block",
        width: uiSize(size),
        height: uiSize(size),
        borderRadius: `${String(UI_RADIUS.pill)}px`,
        bgcolor: color,
        flexShrink: 0,
        boxShadow: tone !== "neutral" ? `0 0 0 2px ${tokens.tones[tone].bg}` : "none",
        ...(pulse
          ? {
              animation: `${pulseKeyframes} 1.8s ease-in-out infinite`,
              "@media (prefers-reduced-motion: reduce)": { animation: "none" },
            }
          : {}),
      }}
    />
  );
}

export interface LoadingMarkProps {
  tone?: UiTone | undefined;
  size?: number | undefined;
  label?: string | undefined;
}

/**
 * Unified compact loading glyph replacing legacy text "Working" chips.
 * Conveys live execution without inflating row height or reflowing text.
 */
export function LoadingMark({
  tone = "accent",
  size = 13,
  label = "Running",
}: LoadingMarkProps): React.JSX.Element {
  const tokens = useUiTokens();
  const color = tokens.tones[tone].solid;
  return (
    <Box
      component="span"
      role="status"
      aria-label={label}
      sx={{
        display: "inline-block",
        width: uiSize(size),
        height: uiSize(size),
        borderRadius: "50%",
        border: `1.75px solid ${tokens.tones[tone].bg}`,
        borderTopColor: color,
        borderRightColor: color,
        flexShrink: 0,
        boxSizing: "border-box",
        animation: `${spinKeyframes} 780ms linear infinite`,
        "@media (prefers-reduced-motion: reduce)": { animation: "none" },
      }}
    />
  );
}

export interface StatusBadgeProps {
  label: string;
  tone?: UiTone | undefined;
  icon?: ReactNode | undefined;
  dot?: boolean | undefined;
  loading?: boolean | undefined;
  mono?: boolean | undefined;
  size?: "xs" | "sm" | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Inert semantic status renderer consolidating legacy StatusChip, TaskChip,
 * CallBadge, StateChip, VerdictChip, EntryBadge, and ScheduleBadge.
 */
export function StatusBadge({
  label,
  tone = "neutral",
  icon,
  dot = false,
  loading = false,
  mono = false,
  size = "sm",
  sx,
}: StatusBadgeProps): React.JSX.Element {
  const tokens = useUiTokens();
  const palette = tokens.tones[tone];

  return (
    <Box
      component="span"
      data-ui-status-badge={tone}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(5),
          height: size === "xs" ? "1.18rem" : "1.35rem",
          px: size === "xs" ? uiSize(6) : uiSize(7),
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: palette.bg,
          border: `1px solid ${palette.border}`,
          color: palette.fg,
          fontFamily: mono ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
          fontSize: size === "xs" ? UI_TYPE.xs : UI_TYPE.sm,
          fontWeight: 620,
          lineHeight: 1,
          letterSpacing: mono ? "0.01em" : "0.005em",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          flexShrink: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {loading ? <LoadingMark tone={tone} size={10} label={label} /> : null}
      {!loading && dot ? <StatusDot tone={tone} size={6} /> : null}
      {!loading && icon ? (
        <Box
          component="span"
          sx={{ display: "inline-flex", alignItems: "center", fontSize: "0.85em" }}
        >
          {icon}
        </Box>
      ) : null}
      <span>{label}</span>
    </Box>
  );
}

export interface TagProps {
  label: string;
  tone?: UiTone | undefined;
  selected?: boolean | undefined;
  leading?: ReactNode | undefined;
  trailing?: ReactNode | undefined;
  onClick?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
  ariaLabel?: string | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Interactive tag/filter pill kept cleanly distinct from inert `StatusBadge`.
 */
export function Tag({
  label,
  tone = "neutral",
  selected = false,
  leading,
  trailing,
  onClick,
  onRemove,
  ariaLabel,
  sx,
}: TagProps): React.JSX.Element {
  const tokens = useUiTokens();
  const palette = selected ? tokens.tones.accent : tokens.tones[tone];

  const baseSx = {
    display: "inline-flex",
    alignItems: "center",
    gap: uiSize(5),
    height: "1.55rem",
    px: uiSize(8),
    borderRadius: `${String(UI_RADIUS.inset)}px`,
    bgcolor: selected ? tokens.accent.softBg : palette.bg,
    border: `1px solid ${selected ? tokens.accent.softBorder : palette.border}`,
    color: selected ? tokens.accent.main : palette.fg,
    fontSize: UI_TYPE.sm,
    fontWeight: selected ? 640 : 540,
    lineHeight: 1,
    whiteSpace: "nowrap",
    transition: `background-color ${UI_MOTION.fast}, border-color ${UI_MOTION.fast}`,
  };

  if (onClick && !onRemove) {
    return (
      <ButtonBase
        aria-label={ariaLabel ?? label}
        aria-pressed={selected}
        onClick={onClick}
        sx={[
          baseSx,
          {
            "@media (hover: hover)": {
              "&:hover": {
                bgcolor: selected ? tokens.accent.softBg : tokens.surface.hover,
                borderColor: tokens.border.strong,
              },
            },
          },
          ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
        ]}
      >
        {leading}
        <span>{label}</span>
        {trailing}
      </ButtonBase>
    );
  }

  return (
    <Box component="span" sx={[baseSx, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>
      {leading}
      {onClick ? (
        <ButtonBase onClick={onClick} sx={{ font: "inherit", color: "inherit" }}>
          {label}
        </ButtonBase>
      ) : (
        <span>{label}</span>
      )}
      {trailing}
      {onRemove ? (
        <ButtonBase
          aria-label={`Remove ${label}`}
          onClick={onRemove}
          sx={{
            ml: "2px",
            width: uiSize(16),
            height: uiSize(16),
            borderRadius: "4px",
            fontSize: UI_TYPE.sm,
            color: tokens.text.muted,
            "&:hover": { color: tokens.text.primary, bgcolor: tokens.surface.hover },
          }}
        >
          ×
        </ButtonBase>
      ) : null}
    </Box>
  );
}
