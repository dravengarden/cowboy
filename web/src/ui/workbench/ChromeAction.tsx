import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import { UI_CHIP_LABEL, UI_ICON, UI_RADIUS, uiHitSlop, uiSize } from "../tokens/designTokens";
import { OpensChevron } from "../primitives/OpensChevron";
import { DropdownCaret } from "../primitives/DropdownCaret";
import { Keycap } from "../primitives/Keycap";
import type { KeyScopeKind } from "../primitives/KeyScope";
import { useUiTokens } from "../primitives/useUiTokens";
import { uiHoverControl, uiHoverGhost } from "../primitives/hoverStyles";
import { uiFocusControlChromeSx } from "../primitives/focusStyles";

export interface ChromeActionProps {
  /** Accessible name and tooltip, e.g. `Reload session runtime`. */
  label: string;
  /** A caller with a rich hover hint can suppress the native title. */
  nativeTitle?: boolean | undefined;
  icon: ReactNode;
  /** Leader slot or chord, if bound. Unbound controls use native button focus. */
  shortcut?: string | undefined;
  onClick: () => void;
  /** Pressed/open state (tinted fill, never an outline). */
  active?: boolean | undefined;
  /** Small attention dot on the icon (e.g. an update is available). */
  dot?: "accent" | "warning" | undefined;
  /** Optional visible text or numeric facts beside the glyph. */
  text?: ReactNode | undefined;
  /** A repeated inline action may omit the resting frame, not its hit area. */
  appearance?: "framed" | "ghost" | undefined;
  /** False when the action's scope (e.g. its pane) does not own focus: the keycap goes `inactive`. */
  inScope?: boolean | undefined;
  /** Where `shortcut` fires (L70); omit for the glyph-based default. */
  scope?: KeyScopeKind | undefined;
  /**
   * `neutral` (default) chrome chip; `primary` = the one solid accent action of
   * a bar (Send); `danger` = an armed stop/destructive action;
   * `warning` = actionable attention. Every tone has
   * the same height, radius and padding — only colour changes.
   */
  tone?: "neutral" | "primary" | "danger" | "warning" | undefined;
  disabled?: boolean | undefined;
  /** Opens a modal, inspector or detail view: ends with the one `OpensChevron` (L68). */
  opens?: boolean | undefined;
  /** Opens a dropdown in place: shows the `DropdownCaret` before the keycap (L68); `true` = open. */
  dropdown?: boolean | "open" | undefined;
  /** Shed the visible keycap when the containing toolbar narrows; shortcut stays in aria-label and tooltip. */
  hideKeycap?: boolean | undefined;
  /** An anchored detail popup may expose its controlled open state. */
  popup?: { id: string; open: boolean } | undefined;
}

/**
 * The one Desktop chrome control: icon + keycap inside one 24px chip with the
 * control radius — the same chip as a `ChoiceMenu` trigger and the companion
 * tabs. When a bar runs out of width, drop optional text first; never stack
 * the keycap under the icon and never hide the key.
 */
export function ChromeAction({
  label,
  nativeTitle = true,
  icon,
  shortcut,
  onClick,
  active = false,
  dot,
  text,
  appearance = "framed",
  inScope = true,
  scope,
  tone = "neutral",
  disabled = false,
  opens = false,
  dropdown,
  hideKeycap = false,
  popup,
}: ChromeActionProps): React.JSX.Element {
  const tokens = useUiTokens();
  const showKeycap = Boolean(shortcut && !hideKeycap);
  const status = tone === "danger" ? tokens.tones.error : tokens.tones.warning;
  const palette =
    tone === "primary"
      ? { bg: tokens.accent.main, border: tokens.accent.main, fg: tokens.accent.contrastText }
      : tone === "danger" || tone === "warning"
        ? {
            bg: status.bg,
            border: status.border,
            fg: status.fg,
          }
        : active
          ? { bg: tokens.accent.softBg, border: tokens.accent.softBorder, fg: tokens.accent.fg }
          : {
              bg: appearance === "ghost" ? "transparent" : tokens.surface.panel,
              border: appearance === "ghost" ? "transparent" : tokens.border.subtle,
              fg: tokens.text.secondary,
            };
  return (
    <ButtonBase
      aria-label={shortcut ? `${label} (${shortcut})` : label}
      aria-pressed={popup ? undefined : active || undefined}
      aria-haspopup={popup ? "dialog" : undefined}
      aria-expanded={popup?.open}
      aria-controls={popup?.open ? popup.id : undefined}
      title={nativeTitle ? (shortcut ? `${label} · ${shortcut}` : label) : undefined}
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
        // L36: drawn as the 24px chip, hit as ≥ 28px.
        ...uiHitSlop(24),
        pl: showKeycap ? uiSize(6) : uiSize(5),
        pr: showKeycap ? uiSize(3) : uiSize(5),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: palette.bg,
        border: `1px solid ${palette.border}`,
        color: palette.fg,
        ...UI_CHIP_LABEL,
        flexShrink: 0,
        opacity: disabled ? 0.45 : 1,
        ...(appearance === "ghost" && tone === "neutral"
          ? uiHoverGhost(tokens, active)
          : uiHoverControl(tokens, tone, active)),
        ...uiFocusControlChromeSx(false, palette.bg),
      }}
    >
      <Box
        component="span"
        sx={{
          position: "relative",
          display: "inline-flex",
          fontSize: UI_ICON.sm,
          lineHeight: 0,
          "& .MuiSvgIcon-root": { fontSize: "inherit", width: UI_ICON.sm, height: UI_ICON.sm },
        }}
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
      {dropdown ? <DropdownCaret open={dropdown === "open"} /> : null}
      {showKeycap && shortcut ? (
        <Keycap
          keys={shortcut}
          size="xs"
          surface={tone === "primary" ? "onSolid" : "default"}
          scope={scope}
          // A disabled control's key does nothing (FOCUS.md: disabled ⇒ inactive).
          state={disabled || !inScope ? "inactive" : active ? "active" : "available"}
        />
      ) : null}
      {opens ? <OpensChevron /> : null}
    </ButtonBase>
  );
}
