import { Box } from "@mui/material";
import { Fragment, type ReactNode } from "react";
import { Keycap } from "../primitives/Keycap";
import { StatusDot } from "../primitives/StatusBadge";
import { useUiTokens } from "../primitives/useUiTokens";
import {
  UI_FONT_FAMILY,
  UI_ICON,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
  type UiTone,
} from "../tokens/designTokens";

export interface TooltipKvRow {
  label: string;
  value: ReactNode;
  mono?: boolean | undefined;
  tone?: UiTone | undefined;
}

export type TooltipKeys = string | readonly string[];

/** A card owns content geometry, not elevation; the tooltip portal owns the
 * one surface, border and shadow. Cards are read-only (no focus targets). */
export function TooltipCard({
  children,
  maxWidth = uiSize(340),
}: {
  children: ReactNode;
  maxWidth?: string | undefined;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      data-ui-tooltip-card=""
      sx={{
        display: "grid",
        minWidth: 0,
        maxWidth,
        boxSizing: "border-box",
        color: tokens.text.primary,
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.xs,
        fontWeight: UI_WEIGHT.regular,
        lineHeight: 1.35,
        overflowWrap: "anywhere",
      }}
    >
      {children}
    </Box>
  );
}

export function TooltipSection({
  children,
  divider = false,
}: {
  children: ReactNode;
  divider?: boolean | undefined;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      data-ui-tooltip-section=""
      sx={{
        display: "grid",
        minWidth: 0,
        px: uiSize(8),
        py: uiSize(6),
        gap: uiSize(5),
        ...(divider ? { borderTop: `1px solid ${tokens.border.subtle}` } : {}),
      }}
    >
      {children}
    </Box>
  );
}

/** An actual v4 keycap, not a differently painted tooltip-only keyboard. */
export function TooltipKeycaps({ keys }: { keys: TooltipKeys }) {
  const caps = typeof keys === "string" ? [keys] : keys;
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        flexWrap: "wrap",
        justifyContent: "flex-end",
        gap: uiSize(3),
        maxWidth: "100%",
      }}
    >
      {caps.map((cap, i) => (
        <Keycap key={i} keys={cap} size="xs" sx={{ borderRadius: uiSize(4) }} />
      ))}
    </Box>
  );
}

export interface TooltipHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  tone?: UiTone | undefined;
  trailing?: ReactNode;
}

export function TooltipHeader({ title, subtitle, leading, tone, trailing }: TooltipHeaderProps) {
  const tokens = useUiTokens();
  return (
    <TooltipSection>
      <Box sx={{ display: "flex", alignItems: "flex-start", minWidth: 0, gap: uiSize(6) }}>
        {tone !== undefined && (
          <Box component="span" sx={{ display: "inline-flex", pt: uiSize(4) }}>
            <StatusDot tone={tone} size={6} />
          </Box>
        )}
        {leading != null && (
          <Box
            component="span"
            sx={{
              display: "inline-flex",
              flexShrink: 0,
              fontSize: UI_ICON.md,
              "& svg": { fontSize: "inherit", width: UI_ICON.md, height: UI_ICON.md },
            }}
          >
            {leading}
          </Box>
        )}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box
            sx={{
              fontSize: UI_TYPE.sm,
              fontWeight: UI_WEIGHT.heading,
              color: tone ? tokens.tones[tone].fg : tokens.text.primary,
            }}
          >
            {title}
          </Box>
          {subtitle != null && (
            <Box sx={{ mt: uiSize(2), color: tokens.text.secondary, whiteSpace: "pre-line" }}>
              {subtitle}
            </Box>
          )}
        </Box>
        {trailing != null && (
          <Box sx={{ ml: "auto", flexShrink: 0, maxWidth: "45%" }}>{trailing}</Box>
        )}
      </Box>
    </TooltipSection>
  );
}

export function TooltipMetaRow({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: uiSize(4), minWidth: 0 }}
    >
      {children}
    </Box>
  );
}

export function TooltipTag({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: UiTone | undefined;
}) {
  const tokens = useUiTokens();
  const palette = tokens.tones[tone];
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        px: uiSize(4),
        py: uiSize(2),
        borderRadius: uiSize(4),
        bgcolor: palette.bg,
        color: palette.fg,
        border: `1px solid ${palette.border}`,
        fontSize: UI_TYPE.xs,
        fontWeight: UI_WEIGHT.medium,
        lineHeight: 1.25,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {children}
    </Box>
  );
}

export function TooltipKvList({ rows }: { rows: readonly TooltipKvRow[] }) {
  const tokens = useUiTokens();
  if (!rows.length) return null;
  return (
    <Box
      component="dl"
      data-ui-tooltip-kv=""
      sx={{
        m: 0,
        display: "grid",
        gridTemplateColumns: "minmax(0, max-content) minmax(0, 1fr)",
        alignItems: "baseline",
        columnGap: uiSize(12),
        rowGap: uiSize(4),
        fontSize: UI_TYPE.xs,
        fontVariantNumeric: "tabular-nums",
        "& dt": { color: tokens.text.muted, maxWidth: uiSize(120) },
      }}
    >
      {rows.map(({ label, value, mono, tone }, index) => (
        <Fragment key={`${label}-${index}`}>
          <Box component="dt">{label}</Box>
          <Box
            component="dd"
            sx={{
              m: 0,
              minWidth: 0,
              textAlign: "right",
              whiteSpace: "pre-line",
              color: tone ? tokens.tones[tone].fg : tokens.text.primary,
              fontFamily: mono ? UI_FONT_FAMILY.mono : "inherit",
            }}
          >
            {value}
          </Box>
        </Fragment>
      ))}
    </Box>
  );
}

export interface TooltipMeterProps {
  label: string;
  /** Percentage of the labeled quantity, clamped only for track geometry. */
  value: number;
  valueLabel?: ReactNode;
  detail?: ReactNode;
  tone?: UiTone | undefined;
}

export function TooltipMeter({
  label,
  value,
  valueLabel,
  detail,
  tone = "accent",
}: TooltipMeterProps) {
  const tokens = useUiTokens();
  const pct = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <Box sx={{ display: "grid", gap: uiSize(3), fontVariantNumeric: "tabular-nums" }}>
      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          gap: uiSize(8),
        }}
      >
        <Box component="span" sx={{ color: tokens.text.secondary }}>
          {label}
        </Box>
        <Box
          component="span"
          sx={{
            color: tokens.tones[tone].fg,
            fontWeight: UI_WEIGHT.strong,
            fontFamily: UI_FONT_FAMILY.mono,
          }}
        >
          {valueLabel ?? `${value}%`}
        </Box>
      </Box>
      <Box
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        sx={{
          height: uiSize(4),
          bgcolor: tokens.surface.subtle,
          borderRadius: uiSize(4),
          overflow: "hidden",
        }}
      >
        <Box
          sx={{
            height: "100%",
            width: `${pct}%`,
            bgcolor: tokens.tones[tone].solid,
            borderRadius: "inherit",
          }}
        />
      </Box>
      {detail != null && <Box sx={{ textAlign: "right", color: tokens.text.muted }}>{detail}</Box>}
    </Box>
  );
}

export function TooltipCodeBlock({ code, lines = 3 }: { code: string; lines?: 2 | 3 | undefined }) {
  const tokens = useUiTokens();
  return (
    <Box
      component="pre"
      sx={{
        m: 0,
        p: uiSize(5),
        borderRadius: uiSize(4),
        bgcolor: tokens.surface.subtle,
        color: tokens.text.secondary,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.xs,
        lineHeight: 1.4,
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        display: "-webkit-box",
        WebkitBoxOrient: "vertical",
        WebkitLineClamp: lines,
        overflow: "hidden",
      }}
    >
      {code}
    </Box>
  );
}

export function TooltipFooter({
  children,
  shortcut,
}: {
  children?: ReactNode;
  shortcut?: TooltipKeys | undefined;
}) {
  const tokens = useUiTokens();
  return (
    <TooltipSection divider>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: children != null ? "space-between" : "flex-end",
          gap: uiSize(8),
          color: tokens.text.muted,
        }}
      >
        {children != null && <Box sx={{ flex: 1, minWidth: 0 }}>{children}</Box>}
        {shortcut != null && <TooltipKeycaps keys={shortcut} />}
      </Box>
    </TooltipSection>
  );
}
