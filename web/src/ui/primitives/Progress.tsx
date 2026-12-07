import { Box, type SxProps, type Theme } from "@mui/material";
import {
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  type UiIconSize,
  type UiTone,
  uiIconDesignPx,
  uiIconSize,
  uiSize,
} from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export interface ProgressProps {
  /** Normalized progress value in 0..100. */
  value: number;
  variant?: "bar" | "ring" | undefined;
  tone?: UiTone | undefined;
  label?: string | undefined;
  showPercent?: boolean | undefined;
  /** Diameter of the ring (named glyph step or design px). */
  size?: UiIconSize | undefined;
  sx?: SxProps<Theme> | undefined;
}

function resolveAutoTone(value: number, tone: UiTone | undefined): UiTone {
  if (tone) return tone;
  if (value >= 85) return "error";
  if (value >= 70) return "warning";
  return "accent";
}

/**
 * Shared linear usage bar and radial context gauge with `tabular-nums`.
 */
export function Progress({
  value,
  variant = "bar",
  tone,
  label,
  showPercent = false,
  size = "lg",
  sx,
}: ProgressProps): React.JSX.Element {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const resolvedTone = resolveAutoTone(clamped, tone);
  const reading = { clamped, resolvedTone, label, showPercent, sx };
  return variant === "ring" ? (
    <ProgressRing {...reading} size={size} />
  ) : (
    <ProgressBar {...reading} />
  );
}

interface ProgressReading {
  clamped: number;
  resolvedTone: UiTone;
  label: string | undefined;
  showPercent: boolean;
  sx: SxProps<Theme> | undefined;
}

function ProgressRing({
  clamped,
  resolvedTone,
  label,
  showPercent,
  size,
  sx,
}: ProgressReading & { size: UiIconSize }): React.JSX.Element {
  const tokens = useUiTokens();
  const strokeColor = tokens.tones[resolvedTone].solid;
  const diameter = uiIconDesignPx(size);
  const stroke = 2.2;
  const r = (diameter - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  return (
    <Box
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? `${String(clamped)}%`}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          flexShrink: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <svg
        style={{ width: uiIconSize(size), height: uiIconSize(size), display: "block" }}
        viewBox={`0 0 ${String(diameter)} ${String(diameter)}`}
        aria-hidden="true"
      >
        <circle
          cx={diameter / 2}
          cy={diameter / 2}
          r={r}
          fill="none"
          stroke={tokens.border.strong}
          strokeWidth={stroke}
        />
        <circle
          cx={diameter / 2}
          cy={diameter / 2}
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform={`rotate(-90 ${String(diameter / 2)} ${String(diameter / 2)})`}
        />
      </svg>
      {showPercent ? (
        <Box
          component="span"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.sm,
            fontWeight: UI_WEIGHT.strong,
            fontVariantNumeric: "tabular-nums",
            color:
              resolvedTone === "accent" ? tokens.text.secondary : tokens.tones[resolvedTone].fg,
          }}
        >
          {`${String(clamped)}%`}
        </Box>
      ) : null}
    </Box>
  );
}

function ProgressBar({
  clamped,
  resolvedTone,
  label,
  showPercent,
  sx,
}: ProgressReading): React.JSX.Element {
  const tokens = useUiTokens();
  const strokeColor = tokens.tones[resolvedTone].solid;
  return (
    <Box
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? `${String(clamped)}%`}
      sx={[
        { display: "flex", flexDirection: "column", gap: uiSize(4), width: "100%", minWidth: 0 },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {label || showPercent ? (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: uiSize(8),
          }}
        >
          <Box
            component="span"
            sx={{
              fontSize: UI_TYPE.sm,
              color: tokens.text.secondary,
              fontWeight: UI_WEIGHT.medium,
            }}
          >
            {label}
          </Box>
          {showPercent ? (
            <Box
              component="span"
              sx={{
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: UI_TYPE.sm,
                fontWeight: UI_WEIGHT.strong,
                fontVariantNumeric: "tabular-nums",
                color: tokens.text.primary,
              }}
            >
              {`${String(clamped)}%`}
            </Box>
          ) : null}
        </Box>
      ) : null}
      <Box
        sx={{
          height: uiSize(5),
          width: "100%",
          borderRadius: `${String(UI_RADIUS.pill)}px`,
          bgcolor: tokens.border.subtle,
          overflow: "hidden",
        }}
      >
        <Box
          sx={{
            height: "100%",
            width: `${String(clamped)}%`,
            borderRadius: `${String(UI_RADIUS.pill)}px`,
            bgcolor: strokeColor,
            transition: "width 200ms ease",
          }}
        />
      </Box>
    </Box>
  );
}
