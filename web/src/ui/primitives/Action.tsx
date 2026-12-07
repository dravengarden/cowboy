import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import {
  UI_ICON,
  UI_MOTION,
  UI_RADIUS,
  UI_TOUCH_TARGET,
  type UiDensity,
  uiSize,
  UI_TYPE,
  UI_WEIGHT,
  UI_CHIP_LABEL,
  uiHitSlop,
} from "../tokens/designTokens";
import { Keycap } from "./Keycap";
import type { KeyScopeKind } from "./KeyScope";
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
  /** Where `shortcut` fires (L70); omit for the glyph-based default. */
  shortcutScope?: KeyScopeKind | undefined;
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
      hoverBg: tokens.accent.solidHover,
      shadow: tokens.shadow.control,
    },
    secondary: {
      bg: active ? tokens.accent.softBg : tokens.surface.panel,
      fg: active ? tokens.accent.fg : tokens.text.primary,
      border: active ? tokens.accent.softBorder : tokens.border.strong,
      hoverBg: active ? tokens.accent.softBg : tokens.surface.elevated,
      shadow: tokens.shadow.control,
    },
    subtle: {
      bg: active ? tokens.accent.softBg : tokens.surface.subtle,
      fg: active ? tokens.accent.fg : tokens.text.secondary,
      border: active ? tokens.accent.softBorder : tokens.border.subtle,
      hoverBg: tokens.surface.hover,
      shadow: "none",
    },
    ghost: {
      bg: active ? tokens.accent.softBg : "transparent",
      fg: active ? tokens.accent.fg : tokens.text.secondary,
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
  shortcutScope,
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
  const iconSize = isTouch ? UI_ICON.lg : density === "comfortable" ? UI_ICON.md : UI_ICON.sm;
  const iconSx = {
    display: "inline-flex",
    alignItems: "center",
    fontSize: iconSize,
    lineHeight: 0,
    "& .MuiSvgIcon-root": { fontSize: "inherit" },
  } as const;
  // Desktop geometry is the chip's (ChromeAction): 24 design px, same radius,
  // padding, label and keycap — a confirm's buttons line up with every chip.
  const minHeight = isTouch
    ? `${String(UI_TOUCH_TARGET.frequent)}px`
    : density === "comfortable"
      ? uiSize(28)
      : uiSize(24);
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
          gap: uiSize(4),
          minHeight,
          height: isTouch ? undefined : minHeight,
          // L36: a compact chip is hit as ≥ 28px without growing.
          ...(isTouch ? {} : uiHitSlop(density === "comfortable" ? 28 : 24)),
          minWidth,
          width: fullWidth ? "100%" : undefined,
          pl: iconOnly ? 0 : isTouch ? uiSize(14) : uiSize(8),
          pr: iconOnly ? 0 : isTouch ? uiSize(14) : shortcut ? uiSize(3) : uiSize(8),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: palette.bg,
          color: palette.fg,
          border: `1px solid ${palette.border}`,
          boxShadow: palette.shadow,
          ...(isTouch
            ? { fontSize: UI_TYPE.base, fontWeight: variant === "primary" ? UI_WEIGHT.strong : UI_WEIGHT.medium }
            : UI_CHIP_LABEL),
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
        <Box component="span" sx={iconSx}>
          {icon}
        </Box>
      ) : null}
      {children ? <span>{children}</span> : null}
      {trailingIcon ? (
        <Box component="span" sx={iconSx}>
          {trailingIcon}
        </Box>
      ) : null}
      {shortcut ? (
        <Keycap
          keys={shortcut}
          size="xs"
          surface={variant === "primary" ? "onSolid" : "default"}
          scope={shortcutScope}
          // A blocked button's key does nothing (FOCUS.md: disabled ⇒ inactive).
          state={isBlocked ? "inactive" : active ? "active" : "available"}
        />
      ) : null}
    </ButtonBase>
  );
}
