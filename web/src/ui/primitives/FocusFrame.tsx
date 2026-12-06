import { KeyScope } from "./KeyScope";
import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { UI_MOTION, UI_RADIUS, type UiRadiusTokens } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export interface FocusFrameProps {
  /** Whether this pane or region owns active keyboard focus. */
  focused: boolean;
  /** Subtle tint behind auxiliary surfaces (Plan, Queue, Drafts) while focused. */
  tinted?: boolean | undefined;
  /** Border radius matching the wrapped container. */
  radius?: keyof UiRadiusTokens | undefined;
  /** Optional semantic region attribute for Desktop keyboard integration. */
  regionId?: string | undefined;
  onFocusCapture?: (() => void) | undefined;
  onClick?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
  children?: ReactNode | undefined;
}

/**
 * Universal paint-only perimeter focus primitive (`::after` overlay at inset 0).
 *
 * Encloses an entire pane (including its header and top border) or focused
 * sub-region with zero layout shift, opaque color-mix boundary, whisper-soft
 * inner bloom, and high-contrast forced-colors fallback.
 */
export function FocusFrame({
  focused,
  tinted = false,
  radius = "flush",
  regionId,
  onFocusCapture,
  onClick,
  sx,
  children,
}: FocusFrameProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Box
      data-ui-focus-frame={focused ? "focused" : "idle"}
      data-desktop-focused={focused ? "true" : undefined}
      data-desktop-region={regionId}
      onFocusCapture={onFocusCapture}
      onClick={onClick}
      sx={[
        {
          position: "relative",
          minWidth: 0,
          minHeight: 0,
          borderRadius: `${String(UI_RADIUS[radius])}px`,
          bgcolor: focused && tinted ? tokens.accent.focusFill : undefined,
          transition: `background-color ${UI_MOTION.fast}`,
          "&::after": {
            content: '""',
            position: "absolute",
            inset: 0,
            boxSizing: "border-box",
            borderRadius: "inherit",
            border: `1px solid ${focused ? tokens.border.focus : "transparent"}`,
            boxShadow: focused ? `inset 0 0 8px 0 ${tokens.accent.focusHalo}` : "none",
            pointerEvents: "none",
            zIndex: 4,
            transition: `border-color ${UI_MOTION.fast}, box-shadow ${UI_MOTION.fast}`,
            "@media (forced-colors: active)": focused
              ? { border: "2px solid Highlight", boxShadow: "none" }
              : {},
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <KeyScope focused={focused}>{children}</KeyScope>
    </Box>
  );
}
