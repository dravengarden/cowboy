import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import {
  UI_MOTION,
  UI_RADIUS,
  UI_TOUCH_TARGET,
  type UiDensity,
  uiSize,
  UI_TYPE,
} from "../tokens/designTokens";
import { Keycap } from "./Keycap";
import { LoadingMark } from "./StatusBadge";
import { useUiTokens } from "./useUiTokens";

export type ActionVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";

export interface ActionProps {
  children?: ReactNode | undefined;
  variant?: ActionVariant | undefined;
  density?: UiDensity | undefined;
  icon?: ReactNode | undefined;
  trailingIcon?: ReactNode | undefined;
  shortcut?: string | undefined;
  active?: boolean | undefined;
  pending?: boolean | undefined;
  disabled?: boolean | undefined;
  iconOnly?: boolean | undefined;
  fullWidth?: boolean | undefined;
  ariaLabel?: string | undefined;
  onClick?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}

function resolveActionPalette(
  tokens: ReturnType<typeof useUiTokens>,
  variant: ActionVariant,
  active: boolean,
): { bg: string; fg: string; border: string; hoverBg: string; shadow: string } {
  const byVariant: Record<
    ActionVariant,
    { bg: string; fg: string; border: string; hoverBg: string; shadow: string }
  > = {
    primary: {
      bg: tokens.accent.main,
      fg: tokens.accent.contrastText,
      border: tokens.accent.main,
      hoverBg: tokens.accent.main,
      shadow: tokens.shadow.control,
    },
    secondary: {
      bg: active ? tokens.accent.softBg : tokens.surface.panel,
      fg: active ? tokens.accent.main : tokens.text.primary,
      border: active ? tokens.accent.softBorder : tokens.border.strong,
      hoverBg: active ? tokens.accent.softBg : tokens.surface.elevated,
      shadow: tokens.shadow.control,
    },
    subtle: {
      bg: active ? tokens.accent.softBg : tokens.surface.subtle,
      fg: active ? tokens.accent.main : tokens.text.secondary,
      border: active ? tokens.accent.softBorder : tokens.border.subtle,
      hoverBg: tokens.surface.hover,
      shadow: "none",
    },
    ghost: {
      bg: active ? tokens.accent.softBg : "transparent",
      fg: active ? tokens.accent.main : tokens.text.secondary,
      border: active ? tokens.accent.softBorder : "transparent",
      hoverBg: tokens.surface.hover,
      shadow: "none",
    },
    danger: {
      bg: tokens.tones.error.bg,
      fg: tokens.tones.error.fg,
      border: tokens.tones.error.border,
      hoverBg: tokens.tones.error.bg,
      shadow: "none",
    },
  };
  return byVariant[variant];
}

/**
 * Unified button primitive with tactile surface depth, rem-scaled icons,
 * decoupled ≥44/48px touch targets, shortcut keycap slot, and pending state.
 */
export function Action({
  children,
  variant = "secondary",
  density = "compact",
  icon,
  trailingIcon,
  shortcut,
  active = false,
  pending = false,
  disabled = false,
  iconOnly = false,
  fullWidth = false,
  ariaLabel,
  onClick,
  sx,
}: ActionProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isBlocked = disabled || pending;

  const isTouch = density === "touch";
  const minHeight = isTouch
    ? `${String(UI_TOUCH_TARGET.frequent)}px`
    : density === "comfortable"
      ? "2rem"
      : "1.75rem";
  const minWidth = iconOnly ? minHeight : undefined;
  const palette = resolveActionPalette(tokens, variant, active);

  return (
    <ButtonBase
      data-ui-action={variant}
      aria-label={ariaLabel}
      aria-busy={pending || undefined}
      aria-pressed={active || undefined}
      disabled={isBlocked}
      onClick={onClick}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: uiSize(6),
          minHeight,
          minWidth,
          width: fullWidth ? "100%" : undefined,
          px: iconOnly ? 0 : isTouch ? uiSize(14) : uiSize(10),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: palette.bg,
          color: palette.fg,
          border: `1px solid ${palette.border}`,
          boxShadow: palette.shadow,
          fontSize: isTouch ? UI_TYPE.base : UI_TYPE.md,
          fontWeight: variant === "primary" ? 650 : 560,
          lineHeight: 1.15,
          whiteSpace: "nowrap",
          flexShrink: 0,
          opacity: disabled ? 0.42 : pending ? 0.72 : 1,
          transition: `background-color ${UI_MOTION.fast}, border-color ${UI_MOTION.fast}, opacity ${UI_MOTION.instant}, transform ${UI_MOTION.instant}`,
          "&:active:not(:disabled)": { transform: "scale(0.985)" },
          "&:focus-visible": {
            outline: "none",
            boxShadow: `0 0 0 2px ${tokens.border.focus}`,
          },
          "@media (hover: hover)": {
            "&:hover:not(:disabled)": {
              bgcolor: palette.hoverBg,
              filter: variant === "primary" ? "brightness(1.07)" : undefined,
              color: variant === "ghost" || variant === "subtle" ? tokens.text.primary : palette.fg,
            },
          },
          "@media (pointer: coarse)": {
            minHeight: uiSize(UI_TOUCH_TARGET.frequent),
            minWidth: iconOnly ? uiSize(UI_TOUCH_TARGET.frequent) : undefined,
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {pending ? (
        <LoadingMark tone={variant === "primary" ? "neutral" : "accent"} size={13} />
      ) : icon ? (
        <Box
          component="span"
          sx={{ display: "inline-flex", alignItems: "center", fontSize: "1.1em" }}
        >
          {icon}
        </Box>
      ) : null}
      {children ? <span>{children}</span> : null}
      {trailingIcon ? (
        <Box
          component="span"
          sx={{ display: "inline-flex", alignItems: "center", fontSize: "1em" }}
        >
          {trailingIcon}
        </Box>
      ) : null}
      {shortcut ? (
        <Keycap
          keys={shortcut}
          size="xs"
          state={active ? "active" : "available"}
          sx={
            variant === "primary"
              ? {
                  color: tokens.accent.contrastText,
                  bgcolor:
                    tokens.mode === "dark" ? "rgba(14, 14, 19, 0.16)" : "rgba(255, 255, 255, 0.22)",
                  borderColor:
                    tokens.mode === "dark" ? "rgba(14, 14, 19, 0.28)" : "rgba(255, 255, 255, 0.36)",
                  boxShadow: "none",
                }
              : undefined
          }
        />
      ) : null}
    </ButtonBase>
  );
}
