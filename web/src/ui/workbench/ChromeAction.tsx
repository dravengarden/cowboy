import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import { UI_MOTION, UI_RADIUS } from "../tokens/designTokens";
import { Keycap } from "../primitives/Keycap";
import { useUiTokens } from "../primitives/useUiTokens";

export interface ChromeActionProps {
  /** Accessible name and tooltip, e.g. `Reload session runtime`. */
  label: string;
  icon: ReactNode;
  /** Leader slot or chord drawn beside the icon (FOCUS.md: every control shows its key). */
  shortcut: string;
  onClick: () => void;
  /** Pressed/open state (tinted fill, never an outline). */
  active?: boolean | undefined;
  /** Small attention dot on the icon (e.g. an update is available). */
  dot?: "accent" | "warning" | undefined;
  /** Optional visible text — only for actions whose icon is ambiguous. */
  text?: string | undefined;
  /** False when the action's scope (e.g. its pane) does not own focus: the keycap goes `inactive`. */
  inScope?: boolean | undefined;
}

/**
 * The one Desktop chrome button: icon + keycap at a fixed 24px height, ghost
 * at rest, tinted when active. Pane-header actions (Reload, Zoom), top-bar
 * utilities (Settings) and side tools (BTW) all use it so chrome reads as one
 * family; never mix text buttons and icon buttons in the same bar.
 */
export function ChromeAction({
  label,
  icon,
  shortcut,
  onClick,
  active = false,
  dot,
  text,
  inScope = true,
}: ChromeActionProps): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      aria-label={`${label} (${shortcut})`}
      aria-pressed={active || undefined}
      title={`${label} · ${shortcut}`}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        height: "24px",
        pl: "5px",
        pr: "3px",
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: active ? tokens.accent.softBg : "transparent",
        color: active ? tokens.accent.main : tokens.text.muted,
        fontSize: "0.7rem",
        fontWeight: 600,
        flexShrink: 0,
        transition: `background-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
        "&:hover": {
          bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
          color: active ? tokens.accent.main : tokens.text.primary,
        },
      }}
    >
      <Box
        component="span"
        sx={{ position: "relative", display: "inline-flex", fontSize: "0.95rem" }}
      >
        {icon}
        {dot ? (
          <Box
            component="span"
            sx={{
              position: "absolute",
              top: "-2px",
              right: "-3px",
              width: "6px",
              height: "6px",
              borderRadius: "50%",
              bgcolor: dot === "warning" ? tokens.tones.warning.solid : tokens.accent.main,
              boxShadow: `0 0 0 1.5px ${tokens.surface.subtle}`,
            }}
          />
        ) : null}
      </Box>
      {text ? <span>{text}</span> : null}
      <Keycap
        keys={shortcut}
        size="xs"
        state={active ? "active" : inScope ? "available" : "inactive"}
      />
    </ButtonBase>
  );
}
