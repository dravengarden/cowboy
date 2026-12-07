import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import {
  UI_BORDER,
  UI_RADIUS,
  UI_SPACE,
  UI_TYPOGRAPHY_VARIANTS,
  type UiRadiusTokens,
  uiSize,
} from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export type StackGap = keyof typeof UI_SPACE | 0;

export interface StackProps {
  direction?: "row" | "column" | undefined;
  gap?: StackGap | undefined;
  align?: "stretch" | "center" | "flex-start" | "flex-end" | "baseline" | undefined;
  justify?: "flex-start" | "center" | "flex-end" | "space-between" | undefined;
  wrap?: boolean | undefined;
  sx?: SxProps<Theme> | undefined;
  children?: ReactNode | undefined;
}

export function Stack({
  direction = "column",
  gap = "sm",
  align,
  justify,
  wrap = false,
  sx,
  children,
}: StackProps): React.JSX.Element {
  const gapPx = gap === 0 ? 0 : UI_SPACE[gap];
  return (
    <Box
      sx={[
        {
          display: "flex",
          flexDirection: direction,
          gap: uiSize(gapPx),
          alignItems: align,
          justifyContent: justify,
          flexWrap: wrap ? "wrap" : "nowrap",
          minWidth: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {children}
    </Box>
  );
}

export type TextRole = keyof typeof UI_TYPOGRAPHY_VARIANTS;

export interface TextProps {
  role?: TextRole | undefined;
  tone?: "primary" | "secondary" | "muted" | "accent" | "success" | "warning" | "error" | undefined;
  weight?: number | undefined;
  truncate?: boolean | undefined;
  tabular?: boolean | undefined;
  as?: "span" | "p" | "div" | "h1" | "h2" | "h3" | "h4" | "code" | undefined;
  sx?: SxProps<Theme> | undefined;
  children?: ReactNode | undefined;
}

const TEXT_ROLE_SX = UI_TYPOGRAPHY_VARIANTS;

export function Text({
  role = "body",
  tone = "primary",
  weight,
  truncate = false,
  tabular = false,
  as = "span",
  sx,
  children,
}: TextProps): React.JSX.Element {
  const tokens = useUiTokens();
  const color =
    tone === "primary"
      ? tokens.text.primary
      : tone === "secondary"
        ? tokens.text.secondary
        : tone === "muted"
          ? tokens.text.muted
          : tone === "accent"
            ? tokens.accent.fg
            : tokens.tones[tone].fg;

  return (
    <Box
      component={as}
      sx={[
        TEXT_ROLE_SX[role],
        {
          color,
          ...(weight !== undefined ? { fontWeight: weight } : {}),
          ...(tabular ? { fontVariantNumeric: "tabular-nums" } : {}),
          ...(truncate
            ? {
                display: "block",
                maxWidth: "100%",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                minWidth: 0,
              }
            : {}),
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {children}
    </Box>
  );
}

export type SurfaceVariant = "canvas" | "subtle" | "panel" | "elevated" | "inset";

export interface SurfaceProps {
  variant?: SurfaceVariant | undefined;
  radius?: keyof UiRadiusTokens | undefined;
  bordered?: boolean | undefined;
  padding?: StackGap | undefined;
  sx?: SxProps<Theme> | undefined;
  children?: ReactNode | undefined;
}

export function Surface({
  variant = "panel",
  radius = "panel",
  bordered = true,
  padding = 0,
  sx,
  children,
}: SurfaceProps): React.JSX.Element {
  const tokens = useUiTokens();
  const bgcolor =
    variant === "canvas"
      ? tokens.surface.canvas
      : variant === "inset"
        ? tokens.surface.inset
        : variant === "subtle"
          ? tokens.surface.subtle
          : variant === "elevated"
            ? tokens.surface.elevated
            : tokens.surface.panel;
  const boxShadow =
    variant === "elevated"
      ? tokens.shadow.panel
      : variant === "panel"
        ? tokens.shadow.control
        : "none";

  return (
    <Box
      data-ui-surface={variant}
      sx={[
        {
          bgcolor,
          color: tokens.text.primary,
          borderRadius: `${String(UI_RADIUS[radius])}px`,
          border: bordered
            ? variant === "elevated"
              ? UI_BORDER.strong
              : UI_BORDER.subtle
            : "none",
          boxShadow,
          p: padding === 0 ? 0 : uiSize(UI_SPACE[padding]),
          boxSizing: "border-box",
          minWidth: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {children}
    </Box>
  );
}

export interface DividerProps {
  orientation?: "horizontal" | "vertical" | undefined;
  strong?: boolean | undefined;
  sx?: SxProps<Theme> | undefined;
}

export function Divider({
  orientation = "horizontal",
  strong = false,
  sx,
}: DividerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const color = strong ? tokens.border.strong : tokens.border.subtle;
  return (
    <Box
      role="separator"
      aria-orientation={orientation}
      sx={[
        orientation === "horizontal"
          ? { height: "1px", width: "100%", bgcolor: color, flexShrink: 0 }
          : { width: "1px", alignSelf: "stretch", bgcolor: color, flexShrink: 0 },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    />
  );
}
