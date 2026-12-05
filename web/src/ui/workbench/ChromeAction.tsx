import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import { UI_MOTION, UI_RADIUS, uiSize, UI_TYPE } from "../tokens/designTokens";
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
   * `neutral` (default) chrome chip; `primary` = the one solid accent action of
   * a bar (Send); `danger` = an armed stop/destructive action. Every tone has
   * the same height, radius and padding — only colour changes.
   */
  tone?: "neutral" | "primary" | "danger" | undefined;
  disabled?: boolean | undefined;
}

/**
 * The one Desktop chrome control: icon + keycap inside one 24px chip with the
 * control radius — the same chip as a `ChoiceMenu` trigger and the companion
 * tabs. When a bar runs out of width, drop optional text first; never stack
 * the keycap under the icon and never hide the key.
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
  tone = "neutral",
  disabled = false,
}: ChromeActionProps): React.JSX.Element {
  const tokens = useUiTokens();
  const palette =
    tone === "primary"
      ? { bg: tokens.accent.main, border: tokens.accent.main, fg: tokens.accent.contrastText }
      : tone === "danger"
        ? {
            bg: tokens.tones.error.bg,
            border: tokens.tones.error.border,
            fg: tokens.tones.error.fg,
          }
        : active
          ? { bg: tokens.accent.softBg, border: tokens.accent.softBorder, fg: tokens.accent.main }
          : { bg: tokens.surface.panel, border: tokens.border.subtle, fg: tokens.text.secondary };
  const quiet = tone === "neutral" && !active;
  return (
    <ButtonBase
      aria-label={`${label} (${shortcut})`}
      aria-pressed={active || undefined}
      title={`${label} · ${shortcut}`}
      data-ui-chrome-action={tone}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: uiSize(4),
        height: uiSize(24),
        pl: uiSize(6),
        pr: uiSize(3),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: palette.bg,
        border: `1px solid ${palette.border}`,
        color: palette.fg,
        fontSize: UI_TYPE.sm,
        fontWeight: 620,
        flexShrink: 0,
        opacity: disabled ? 0.45 : 1,
        transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}, filter ${UI_MOTION.instant}`,
        "&:hover": {
          bgcolor: quiet ? tokens.surface.hover : palette.bg,
          borderColor: quiet ? tokens.border.strong : palette.border,
          color: quiet ? tokens.text.primary : palette.fg,
          filter: tone === "neutral" ? undefined : "brightness(1.08)",
        },
      }}
    >
      <Box
        component="span"
        sx={{ position: "relative", display: "inline-flex", fontSize: UI_TYPE.lg, lineHeight: 0 }}
      >
        {icon}
        {dot ? (
          <Box
            component="span"
            sx={{
              position: "absolute",
              top: "-2px",
              right: uiSize(-3),
              width: uiSize(6),
              height: uiSize(6),
              borderRadius: "50%",
              bgcolor: dot === "warning" ? tokens.tones.warning.solid : tokens.accent.main,
              boxShadow: `0 0 0 1.5px ${tokens.surface.panel}`,
            }}
          />
        ) : null}
      </Box>
      {text ? <span>{text}</span> : null}
      <Keycap
        keys={shortcut}
        size="xs"
        surface={tone === "primary" ? "onSolid" : "default"}
        state={active ? "active" : inScope ? "available" : "inactive"}
      />
    </ButtonBase>
  );
}

/**
 * Spread into the `sx` of any toolbar or header that holds `ChromeAction`s:
 * below `designPx` (at the default font scale) of its own width, the chips
 * shed their keycaps — the shortcut stays in the tooltip and accessible name —
 * so the title keeps its room and keycaps never stack (FOCUS.md "Tight headers
 * shed keycaps").
 */
export function shedKeycapsBelow(designPx: number): Record<string, unknown> {
  return {
    containerType: "inline-size",
    [`@container (max-width: ${uiSize(designPx)})`]: {
      "& [data-ui-chrome-action] [data-ui-keycap]": { display: "none" },
    },
  };
}
