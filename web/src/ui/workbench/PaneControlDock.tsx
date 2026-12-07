import { Box } from "@mui/material";
import type { ReactNode } from "react";
import { useUiTokens } from "../primitives/useUiTokens";
import { UI_FONT_FAMILY, UI_RADIUS, UI_TYPE, uiSize } from "../tokens/designTokens";

export interface PaneControlDockProps {
  children: ReactNode;
  contextual?: ReactNode;
}

/**
 * A pane's persistent controls and optional contextual actions. Anchor the
 * entire stack to the pane (not its scroller) and let it grow upward. Each
 * row keeps its own intrinsic width, so neither axis of the main bar moves
 * when a contextual row mounts. The gap passes pointer input to the pane.
 */
export function PaneControlDock({ children, contextual }: PaneControlDockProps) {
  const tokens = useUiTokens();
  const bar = {
    display: "flex",
    flexDirection: "row",
    flex: "0 0 auto",
    alignItems: "center",
    gap: uiSize(4),
    maxWidth: "100%",
    pointerEvents: "auto",
    px: uiSize(4),
    py: uiSize(2),
    fontFamily: UI_FONT_FAMILY.ui,
    fontSize: UI_TYPE.sm,
    color: tokens.text.secondary,
    whiteSpace: "nowrap",
    bgcolor: tokens.surface.elevated,
    border: `1px solid ${tokens.border.subtle}`,
    borderRadius: `${UI_RADIUS.panel}px`,
    boxShadow: tokens.shadow.control,
    boxSizing: "border-box",
    overflowX: "auto",
    overflowY: "hidden",
    scrollbarWidth: "none",
    "& > *": { flexShrink: 0 },
  } as const;
  return (
    <Box
      data-ui-pane-control-dock=""
      sx={{
        position: "absolute",
        bottom: uiSize(10),
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 4,
        // Keep the centering container's width independent of either bar.
        // A content-sized stack can otherwise move the main row by a
        // fractional pixel when the wider contextual row comes and goes.
        width: "100%",
        maxWidth: "calc(100% - 16px)",
        pointerEvents: "none",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: uiSize(4),
      }}
    >
      {contextual ? (
        <Box data-ui-pane-control-dock-contextual="" sx={bar}>
          {contextual}
        </Box>
      ) : null}
      <Box data-ui-pane-control-dock-main="" sx={bar}>
        {children}
      </Box>
    </Box>
  );
}

export function PaneControlDockDivider() {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      aria-hidden
      sx={{ width: "1px", height: uiSize(14), bgcolor: tokens.border.subtle, flexShrink: 0 }}
    />
  );
}
