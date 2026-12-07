import { Box, Tooltip } from "@mui/material";
import type { ReactNode } from "react";
import { UI_FONT_FAMILY, UI_RADIUS, type UiTone, uiSize, UI_TYPE, UI_WEIGHT } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export interface MicroBadgeSpec {
  readonly id: string;
  /**
   * The badge's meaning in words. It is NOT drawn — it becomes the tooltip
   * title and accessible name; the badge shows only its glyph (+ `count`).
   */
  readonly label: string;
  /**
   * A number that is data (workers, forks, notes, approvals): drawn beside the
   * glyph. A string is a data token drawn the same way (the `+n` overflow).
   */
  readonly count?: number | string | undefined;
  readonly tone?: UiTone | undefined;
  readonly icon?: ReactNode | undefined;
  /** Full sentence for the tooltip / accessible name. */
  readonly hint?: string | undefined;
}

/**
 * The row-fact badge of dense lists (FOCUS.md "Row badges"): a coloured glyph
 * on a tone tint (16px), plus a number only when the number is the data. No
 * words — the meaning is the tooltip (label + hint) and the accessible name.
 */
export function MicroBadge({
  label,
  count,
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
      aria-label={hint ? `${label} — ${hint}` : label}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: uiSize(2),
        height: uiSize(16),
        minWidth: uiSize(16),
        px: count !== undefined ? uiSize(3) : 0,
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        bgcolor: tone === "neutral" ? tokens.surface.hover : palette.bg,
        color: tone === "neutral" ? tokens.text.secondary : palette.fg,
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.xs,
        fontWeight: UI_WEIGHT.strong,
        lineHeight: 1,
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
        flexShrink: 0,
        // Set explicit width/height alongside fontSize so browser minimum font-size
        // floors (e.g. 12px on CJK desktops) never inflate compact micro-badge glyphs.
        "& svg": { fontSize: uiSize(10.5), width: uiSize(10.5), height: uiSize(10.5) },
      }}
    >
      {icon}
      {count !== undefined ? <span>{String(count)}</span> : null}
    </Box>
  );
  return (
    <Tooltip
      title={
        hint ? (
          <span>
            <strong>{label}</strong>
            <br />
            {hint}
          </span>
        ) : (
          label
        )
      }
      placement="bottom"
      disableInteractive
    >
      {badge}
    </Tooltip>
  );
}

/** Most badges a row may show before folding (requirements L12). */
export const MICRO_BADGE_MAX = 5;

/**
 * One line of micro badges: attention first (caller orders), at most `max`
 * (never more than `MICRO_BADGE_MAX`) visible, the rest folded into `+n` with
 * the full list in its tooltip.
 */
export function MicroBadgeLine({
  badges,
  max = MICRO_BADGE_MAX,
}: {
  badges: readonly MicroBadgeSpec[];
  max?: number | undefined;
}): React.JSX.Element | null {
  if (badges.length === 0) return null;
  const limit = Math.max(1, Math.min(max, MICRO_BADGE_MAX));
  const shown = badges.slice(0, limit);
  const rest = badges.slice(limit);
  return (
    <Box
      component="span"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(3),
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {shown.map((b) => (
        <MicroBadge key={b.id} {...b} />
      ))}
      {rest.length > 0 ? (
        <MicroBadge
          id="more"
          label={`${String(rest.length)} more`}
          count={`+${String(rest.length)}`}
          hint={rest.map((b) => b.hint ?? b.label).join(" · ")}
        />
      ) : null}
    </Box>
  );
}
