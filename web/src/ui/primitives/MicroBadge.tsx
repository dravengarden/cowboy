import { Box, Tooltip } from "@mui/material";
import type { ReactNode } from "react";
import { UI_FONT_FAMILY, UI_RADIUS, type UiTone } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export interface MicroBadgeSpec {
  readonly id: string;
  /** Shortest meaningful text: `1 approval`, `2 bg`, `→3.129`, `09:00`. */
  readonly label: string;
  readonly tone?: UiTone | undefined;
  readonly icon?: ReactNode | undefined;
  /** Full sentence for the tooltip / accessible name. */
  readonly hint?: string | undefined;
}

/**
 * The row-fact badge of dense lists (FOCUS.md "Row badge line"): 15px tall,
 * 10px text, tone-tinted fill, no border, tail radius, optional 11px glyph.
 * Badges never sit beside a title; they share one optional third line.
 */
export function MicroBadge({
  label,
  tone = "neutral",
  icon,
  hint,
}: MicroBadgeSpec): React.JSX.Element {
  const tokens = useUiTokens();
  const palette = tokens.tones[tone];
  const badge = (
    <Box
      component="span"
      role="note"
      aria-label={hint ?? label}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: "3px",
        height: "15px",
        px: "4px",
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        bgcolor: tone === "neutral" ? tokens.surface.hover : palette.bg,
        color: tone === "neutral" ? tokens.text.secondary : palette.fg,
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: "0.625rem",
        fontWeight: 620,
        lineHeight: 1,
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
        flexShrink: 0,
        "& svg": { fontSize: "0.6875rem" },
      }}
    >
      {icon}
      {label}
    </Box>
  );
  return hint ? (
    <Tooltip title={hint} placement="bottom" disableInteractive>
      {badge}
    </Tooltip>
  ) : (
    badge
  );
}

/**
 * One line of micro badges: attention first (caller orders), at most `max`
 * visible, the rest folded into `+n` with the full list in its tooltip.
 */
export function MicroBadgeLine({
  badges,
  max = 4,
}: {
  badges: readonly MicroBadgeSpec[];
  max?: number | undefined;
}): React.JSX.Element | null {
  if (badges.length === 0) return null;
  const shown = badges.slice(0, max);
  const rest = badges.slice(max);
  return (
    <Box
      component="span"
      sx={{ display: "flex", alignItems: "center", gap: "3px", minWidth: 0, overflow: "hidden" }}
    >
      {shown.map((b) => (
        <MicroBadge key={b.id} {...b} />
      ))}
      {rest.length > 0 ? (
        <MicroBadge
          id="more"
          label={`+${String(rest.length)}`}
          hint={rest.map((b) => b.hint ?? b.label).join(" · ")}
        />
      ) : null}
    </Box>
  );
}
