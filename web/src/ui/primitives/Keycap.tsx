import { Box, type SxProps, type Theme } from "@mui/material";
import { UI_FONT_FAMILY, UI_MOTION, UI_RADIUS, uiSize, UI_TYPE } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export type KeycapState = "available" | "active" | "inactive";

/**
 * `default` sits on neutral chrome; `onSolid` sits inside a solid accent
 * button (Send), where the accent-tinted `active` cap would vanish.
 */
export type KeycapSurface = "default" | "onSolid";

export interface KeycapProps {
  /** Key sequence displayed inside the machined cap, e.g. `␣V`, `⌘K`, `gt`. */
  keys: string;
  state?: KeycapState | undefined;
  size?: "xs" | "sm" | undefined;
  surface?: KeycapSurface | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Precision machined micro-keycap used uniformly across Desktop chrome,
 * tab bars, command menus, and modal shortcut bars.
 */
export function Keycap({
  keys,
  state = "available",
  size = "sm",
  surface = "default",
  sx,
}: KeycapProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isActive = state === "active";
  const isInactive = state === "inactive";

  return (
    <Box
      component="kbd"
      data-ui-keycap=""
      data-shortcut-state={state}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          minWidth: size === "xs" ? "1.1rem" : "1.25rem",
          height: size === "xs" ? "1.05rem" : "1.2rem",
          px: size === "xs" ? uiSize(4) : uiSize(5),
          borderRadius: `${String(UI_RADIUS.tail + 1)}px`,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: size === "xs" ? UI_TYPE.xs : UI_TYPE.xs,
          fontWeight: isActive ? 700 : 600,
          lineHeight: 1,
          letterSpacing: "0.02em",
          whiteSpace: "nowrap",
          userSelect: "none",
          flexShrink: 0,
          color: isActive ? tokens.keycap.activeFg : isInactive ? tokens.text.muted : tokens.keycap.fg,
          bgcolor: isActive ? tokens.keycap.activeBg : tokens.keycap.bg,
          border: `1px solid ${isActive ? tokens.keycap.activeBorder : tokens.keycap.border}`,
          boxShadow: isActive ? `0 0 0 1px ${tokens.accent.focusHalo}` : tokens.shadow.control,
          opacity: isInactive ? 0.48 : 1,
          ...(surface === "onSolid"
            ? {
                color: tokens.accent.contrastText,
                bgcolor: "color-mix(in oklch, var(--cb-accent-onSolid) 16%, transparent)",
                border: "1px solid color-mix(in oklch, var(--cb-accent-onSolid) 18%, transparent)",
                boxShadow: "inset 0 1px 0 color-mix(in oklch, var(--cb-accent-onSolid) 18%, transparent)",
                opacity: 0.92,
              }
            : {}),
          transition: `background-color ${UI_MOTION.fast}, border-color ${UI_MOTION.fast}, color ${UI_MOTION.fast}`,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {keys}
    </Box>
  );
}
