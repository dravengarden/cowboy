import type { ReactNode } from "react";
import type { UiTone } from "../tokens/designTokens";
import { Keycap } from "./Keycap";
import { LoadingMark, StatusBadge, StatusDot } from "./StatusBadge";
import { StatusGlyph, glyphStatusFromWord } from "./StatusGlyph";

/** What a list row knows about itself; every field optional. */
export interface RowBadgeSource {
  readonly icon?: ReactNode | undefined;
  readonly running?: boolean | undefined;
  readonly badge?: string | undefined;
  readonly badgeTone?: UiTone | undefined;
  readonly statusTone?: UiTone | undefined;
}

/**
 * Leading glyph of a row: its kind icon; a row without one (a session) shows
 * its status glyph instead, so every row starts with exactly one glyph
 * (FOCUS.md "Row badge rule"). Wrap in `FirstLineGlyph` for multi-line rows.
 */
export function RowLeadingGlyph({ row }: { row: RowBadgeSource }): React.JSX.Element | null {
  if (row.icon) return <>{row.icon}</>;
  if (row.running) return <LoadingMark tone="accent" size={12} />;
  const status = glyphStatusFromWord(row.badge);
  if (status) return <StatusGlyph status={status} label={row.badge} size={13} />;
  if (row.statusTone) return <StatusDot tone={row.statusTone} size={6} />;
  return null;
}

/**
 * Trailing badge of a row, by the badge rule: a status is a glyph (never a
 * word pill) and is not repeated when it is already the leading glyph; a
 * shortcut is a keycap; only data (versions, counts) keeps a compact pill.
 */
export function RowTrailingBadge({ row }: { row: RowBadgeSource }): React.JSX.Element | null {
  const badge = row.badge;
  if (!badge) return null;
  const status = glyphStatusFromWord(badge);
  if (status) return row.icon ? <StatusGlyph status={status} label={badge} size={12} /> : null;
  if (badge.startsWith("␣")) return <Keycap keys={badge} size="xs" />;
  return <StatusBadge label={badge} tone={row.badgeTone ?? "neutral"} size="xs" />;
}
