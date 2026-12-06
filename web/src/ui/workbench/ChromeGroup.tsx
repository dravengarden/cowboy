import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { UI_RADIUS } from "../tokens/designTokens";
import { useUiTokens } from "../primitives/useUiTokens";

export interface ChromeGroupProps {
  /** `ChromeAction` / `ChoiceMenu` chips; they lose their own frame inside. */
  children: ReactNode;
  /** Accessible name of the group (e.g. `Sidebar actions`). */
  label: string;
  sx?: SxProps<Theme> | undefined;
}

/** A neutral `ChromeAction` that is not pressed. */
const RESTING_ACTION = `[data-ui-chrome-action="neutral"]:not([aria-pressed="true"])`;
/** A neutral `ChoiceMenu` trigger whose menu is closed. */
const RESTING_MENU = `[data-ui-choice-menu][data-ui-choice-tone="neutral"][aria-expanded="false"]`;

/**
 * Joins related chrome chips into one framed control with hairline dividers
 * (FOCUS.md "Visual hierarchy"): a header's actions read as one cluster
 * instead of separate floating boxes, and every chip keeps its keycap.
 */
export function ChromeGroup({ children, label, sx }: ChromeGroupProps): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      role="group"
      aria-label={label}
      data-ui-chrome-group=""
      sx={[
        {
          display: "inline-flex",
          alignItems: "stretch",
          flexShrink: 0,
          border: `1px solid ${tokens.border.subtle}`,
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.surface.panel,
          overflow: "hidden",
          // Doubled attribute selectors outrank the chips' own emotion classes.
          // Every joined chip loses its own frame…
          "&& > [data-ui-chrome-action], && > [data-ui-choice-menu]": {
            border: "none",
            borderRadius: 0,
            boxShadow: "none",
          },
          // …but only a resting neutral chip loses its fill: an active toggle,
          // a primary/danger action and an open or toned menu keep theirs, so
          // state stays visible inside the group (R3-17).
          [`&& > ${RESTING_ACTION}, && > ${RESTING_MENU}`]: { bgcolor: "transparent" },
          [`&& > ${RESTING_ACTION}:hover, && > ${RESTING_MENU}:hover`]: {
            bgcolor: tokens.surface.hover,
          },
          // Joined chips touch: hit slop grows only up and down (the group
          // clips it to its frame), never into the neighbour (R2-18).
          "&& > [data-ui-chrome-action]::after, && > [data-ui-choice-menu]::after": {
            left: 0,
            right: 0,
          },
          "&&& > * + *": { borderLeft: `1px solid ${tokens.border.subtle}` },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {children}
    </Box>
  );
}
