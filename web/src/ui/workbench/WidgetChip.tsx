import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import { Keycap } from "../primitives/Keycap";
import type { KeyScopeKind } from "../primitives/KeyScope";
import { LoadingMark } from "../primitives/StatusBadge";
import { uiFocusControlChromeSx } from "../primitives/focusStyles";
import { uiHoverControl, uiHoverGhost } from "../primitives/hoverStyles";
import { useUiTokens } from "../primitives/useUiTokens";
import {
  UI_BORDER,
  UI_CHIP_LABEL,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_SPACE,
  uiHitSlop,
  uiSize,
} from "../tokens/designTokens";

export type WidgetChipVariant = "primary" | "secondary" | "danger" | "ghost";

export interface WidgetChipProps {
  variant?: WidgetChipVariant | undefined;
  children: ReactNode;
  shortcut?: string | null | undefined;
  inScope?: boolean | undefined;
  scope?: KeyScopeKind | undefined;
  disabled?: boolean | undefined;
  busy?: boolean | undefined;
  busyLabel?: string | undefined;
  title?: string | undefined;
  icon?: ReactNode;
  iconSize?: "xs" | "sm" | undefined;
  trailingIcon?: ReactNode;
  onClick?: (() => void) | undefined;
  href?: string | undefined;
  target?: string | undefined;
  rel?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-expanded"?: boolean | undefined;
  "aria-controls"?: string | undefined;
  [key: `data-${string}`]: string | boolean | undefined;
}

/** Text-first decision chip; keycap state and disabled paint cannot diverge. */
export function WidgetChip({
  variant = "secondary",
  children,
  shortcut,
  inScope = true,
  scope,
  disabled = false,
  busy = false,
  busyLabel,
  icon,
  iconSize = "xs",
  trailingIcon,
  onClick,
  href,
  target,
  rel,
  ...props
}: WidgetChipProps) {
  const tokens = useUiTokens();
  const blocked = disabled || busy;
  const primary = variant === "primary";
  const ghost = variant === "ghost";
  const bg = blocked
    ? tokens.surface.subtle
    : primary
      ? tokens.accent.solid
      : ghost
        ? "transparent"
        : tokens.surface.panel;
  const fg = blocked
    ? tokens.text.muted
    : primary
      ? tokens.accent.onSolid
      : variant === "danger"
        ? tokens.tones.error.fg
        : ghost
          ? tokens.text.secondary
          : tokens.text.primary;
  const border = blocked
    ? UI_BORDER.subtle
    : primary
      ? `1px solid ${tokens.accent.solid}`
      : ghost
        ? "1px solid transparent"
        : UI_BORDER.default;
  return (
    <ButtonBase
      {...props}
      {...(href ? { href: blocked ? undefined : href, target, rel, component: "a" as const } : {})}
      data-ui-widget-chip={variant}
      data-desktop-claims="Space"
      disabled={blocked}
      disableRipple
      aria-busy={busy || undefined}
      onClick={blocked ? undefined : onClick}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "flex-start",
        gap: uiSize(UI_SPACE.xs),
        minHeight: uiSize(24),
        height: "auto",
        minWidth: 0,
        maxWidth: "100%",
        pl: uiSize(UI_SPACE.sm),
        pr: uiSize(shortcut ? 3 : UI_SPACE.sm),
        py: uiSize(3),
        boxSizing: "border-box",
        ...uiHitSlop(24),
        borderRadius: `${UI_RADIUS.control}px`,
        border,
        bgcolor: bg,
        color: fg,
        opacity: 1,
        fontFamily: UI_FONT_FAMILY.ui,
        ...UI_CHIP_LABEL,
        lineHeight: 1.3,
        textAlign: "left",
        whiteSpace: "normal",
        textDecoration: "none",
        ...(!blocked
          ? ghost
            ? uiHoverGhost(tokens)
            : uiHoverControl(tokens, variant === "secondary" ? "neutral" : variant)
          : {}),
        ...uiFocusControlChromeSx(true, bg),
        "&.Mui-disabled": { bgcolor: bg, color: fg, opacity: 1 },
        "& .MuiSvgIcon-root": {
          fontSize: UI_ICON[iconSize],
          width: UI_ICON[iconSize],
          height: UI_ICON[iconSize],
          flexShrink: 0,
        },
      }}
    >
      {busy ? (
        <Box component="span" aria-hidden aria-label={busyLabel} sx={{ display: "inline-flex" }}>
          <LoadingMark size="xs" decorative />
        </Box>
      ) : (
        icon
      )}
      <Box component="span" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {children}
      </Box>
      {trailingIcon}
      {shortcut ? (
        <Keycap
          keys={shortcut}
          size="xs"
          scope={scope}
          surface={primary && !blocked ? "onSolid" : "default"}
          state={!blocked && inScope ? "available" : "inactive"}
        />
      ) : null}
    </ButtonBase>
  );
}
