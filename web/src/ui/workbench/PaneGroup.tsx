import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { UI_RADIUS, uiSize } from "../tokens/designTokens";
import { FocusFrame } from "../primitives/FocusFrame";
import { Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";

export interface PaneHeaderProps {
  title: ReactNode;
  focused?: boolean | undefined;
  leading?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  height?: number | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Crisp 36px pane header aligned across Navigator, Prompt, and Work panes.
 */
export function PaneHeader({
  title,
  focused = false,
  leading,
  actions,
  height = 36,
  sx,
}: PaneHeaderProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Box
      data-desktop-pane-header=""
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
          borderBottom: `1px solid ${tokens.border.subtle}`,
          boxSizing: "border-box",
          flexShrink: 0,
          minWidth: 0,
          overflow: "hidden",
          // Tight headers shed keycaps (kept in tooltips) before the title
          // loses its space (FOCUS.md "Tight headers shed keycaps").
          containerType: "inline-size",
          [`@container (max-width: ${uiSize(420)})`]: {
            "& [data-ui-chrome-action] [data-ui-keycap]": { display: "none" },
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(7),
          minWidth: uiSize(72),
          flex: 1,
          overflow: "hidden",
        }}
      >
        <Box
          component="span"
          aria-hidden="true"
          sx={{
            width: uiSize(6),
            height: uiSize(6),
            borderRadius: "50%",
            bgcolor: focused ? tokens.accent.main : tokens.border.strong,
            flexShrink: 0,
            transition: "background-color 140ms ease",
          }}
        />
        {leading}
        {typeof title === "string" ? (
          <Text role="overline" tone={focused ? "primary" : "muted"} truncate>
            {title}
          </Text>
        ) : (
          title
        )}
      </Box>
      {actions ? (
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}>
          {actions}
        </Box>
      ) : null}
    </Box>
  );
}

export interface SurfaceHostProps {
  /** Stable pane/surface instance ID for scoped focus & command dispatch. */
  instanceId: string;
  focused: boolean;
  header?: ReactNode | undefined;
  footer?: ReactNode | undefined;
  tintedWhenFocused?: boolean | undefined;
  onActivate?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
  children: ReactNode;
}

/**
 * Trusted host frame wrapping any compiled SurfaceKind, declarative Plugin
 * surface, or sandboxed app. Paints the zero-shift `FocusFrame` around the
 * entire pane — including its header and top border — with zero double seam.
 */
export function SurfaceHost({
  instanceId,
  focused,
  header,
  footer,
  tintedWhenFocused = false,
  onActivate,
  sx,
  children,
}: SurfaceHostProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <FocusFrame
      focused={focused}
      tinted={tintedWhenFocused}
      radius="flush"
      regionId={instanceId}
      onFocusCapture={onActivate}
      onClick={onActivate}
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          height: "100%",
          bgcolor: tokens.surface.canvas,
          overflow: "hidden",
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {header}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          overflow: "auto",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {children}
      </Box>
      {footer}
    </FocusFrame>
  );
}

export interface PaneGroupProps {
  direction?: "row" | "column" | undefined;
  dividers?: boolean | undefined;
  sx?: SxProps<Theme> | undefined;
  children: ReactNode;
}

export function PaneGroup({
  direction = "row",
  dividers = true,
  sx,
  children,
}: PaneGroupProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Box
      data-ui-pane-group={direction}
      sx={[
        {
          display: "flex",
          flexDirection: direction,
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          height: "100%",
          bgcolor: tokens.surface.canvas,
          ...(dividers
            ? {
                "& > *:not(:last-child)":
                  direction === "row"
                    ? { borderRight: `1px solid ${tokens.border.subtle}` }
                    : { borderBottom: `1px solid ${tokens.border.subtle}` },
              }
            : {}),
          borderRadius: `${String(UI_RADIUS.flush)}px`,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {children}
    </Box>
  );
}
