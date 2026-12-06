import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import {
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_SPACE,
  type UiRadiusTokens,
  uiSize,
  UI_TYPE,
  UI_WEIGHT,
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

export type TextRole =
  | "title"
  | "section"
  | "body"
  | "reading"
  | "caption"
  | "micro"
  | "mono"
  | "overline";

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

const TEXT_ROLE_SX: Record<TextRole, Record<string, unknown>> = {
  title: {
    fontFamily: UI_FONT_FAMILY.ui,
    fontSize: UI_TYPE.xl,
    fontWeight: UI_WEIGHT.heading,
    lineHeight: 1.3,
    letterSpacing: "-0.015em",
  },
  section: {
    fontFamily: UI_FONT_FAMILY.ui,
    fontSize: UI_TYPE.lg,
    fontWeight: UI_WEIGHT.heading,
    lineHeight: 1.35,
    letterSpacing: "-0.01em",
  },
  body: {
    fontFamily: UI_FONT_FAMILY.ui,
    fontSize: UI_TYPE.base,
    fontWeight: UI_WEIGHT.regular,
    lineHeight: 1.48,
  },
  reading: {
    fontFamily: UI_FONT_FAMILY.reading,
    fontSize: UI_TYPE.xl,
    fontWeight: UI_WEIGHT.regular,
    lineHeight: "var(--cowboy-reading-line-height, 1.6)",
  },
  caption: {
    fontFamily: UI_FONT_FAMILY.ui,
    fontSize: UI_TYPE.md,
    fontWeight: UI_WEIGHT.regular,
    lineHeight: 1.38,
  },
  micro: { fontFamily: UI_FONT_FAMILY.ui, fontSize: UI_TYPE.sm, fontWeight: UI_WEIGHT.medium, lineHeight: 1.25 },
  mono: {
    fontFamily: UI_FONT_FAMILY.mono,
    fontSize: UI_TYPE.md,
    fontWeight: UI_WEIGHT.medium,
    lineHeight: 1.4,
  },
  overline: {
    fontFamily: UI_FONT_FAMILY.ui,
    fontSize: UI_TYPE.xs,
    fontWeight: UI_WEIGHT.overline,
    lineHeight: 1.2,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
  },
};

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
            ? `1px solid ${variant === "elevated" ? tokens.border.strong : tokens.border.subtle}`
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
