import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import { UI_MOTION, UI_RADIUS } from "../tokens/designTokens";
import { Keycap } from "../primitives/Keycap";
import { useUiTokens } from "../primitives/useUiTokens";

export interface ChromeActionProps {
  /** Accessible name and tooltip, e.g. `Reload session runtime`. */
  label: string;
  icon: ReactNode;
  /** Leader slot or chord drawn inside the control (FOCUS.md: every control shows its key). */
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
  /**
   * `inline` (default): icon and keycap side by side in one 24px chip — pane
   * headers, top bar, list headers. `stacked`: keycap under the icon in one
   * narrow control — tight toolbars where width is scarce (Prompt action row).
   */
  layout?: "inline" | "stacked" | undefined;
}

/**
 * The one Desktop chrome control. Icon and keycap always sit inside the same
 * visible chip (quiet panel fill + hairline), so a key never floats apart
 * from the thing it runs, and every chrome control — `ChromeAction`, the
 * `ChoiceMenu` trigger, companion tabs — reads as one family. Active = accent
 * tint. Text buttons and icon buttons never mix within one bar.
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
  layout = "inline",
}: ChromeActionProps): React.JSX.Element {
  const tokens = useUiTokens();
  const stacked = layout === "stacked";
  return (
    <ButtonBase
      aria-label={`${label} (${shortcut})`}
      aria-pressed={active || undefined}
      title={`${label} · ${shortcut}`}
      data-ui-chrome-action={layout}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      sx={{
        display: "inline-flex",
        flexDirection: stacked ? "column" : "row",
        alignItems: "center",
        justifyContent: "center",
        gap: stacked ? "2px" : "4px",
        height: stacked ? "34px" : "24px",
        minWidth: stacked ? "34px" : undefined,
        px: stacked ? "3px" : undefined,
        pl: stacked ? undefined : "6px",
        pr: stacked ? undefined : "3px",
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: active ? tokens.accent.softBg : tokens.surface.panel,
        border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
        color: active ? tokens.accent.main : tokens.text.secondary,
        fontSize: "0.7rem",
        fontWeight: 600,
        flexShrink: 0,
        transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
        "&:hover": {
          bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
          borderColor: active ? tokens.accent.softBorder : tokens.border.strong,
          color: active ? tokens.accent.main : tokens.text.primary,
        },
      }}
    >
      <Box
        component="span"
        sx={{ position: "relative", display: "inline-flex", fontSize: "0.9rem", lineHeight: 0 }}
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
              boxShadow: `0 0 0 1.5px ${tokens.surface.panel}`,
            }}
          />
        ) : null}
      </Box>
      {text && !stacked ? <span>{text}</span> : null}
      <Keycap
        keys={shortcut}
        size="xs"
        state={active ? "active" : inScope ? "available" : "inactive"}
        sx={stacked ? { height: "0.95rem", fontSize: "0.58rem", px: "3px" } : undefined}
      />
    </ButtonBase>
  );
}
