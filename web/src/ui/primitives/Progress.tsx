import { Box, type SxProps, type Theme } from "@mui/material";
import { UI_FONT_FAMILY, UI_RADIUS, type UiTone, uiSize, UI_TYPE, UI_WEIGHT } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export interface ProgressProps {
  /** Normalized progress value in 0..100. */
  value: number;
  variant?: "bar" | "ring" | undefined;
  tone?: UiTone | undefined;
  label?: string | undefined;
  showPercent?: boolean | undefined;
  size?: number | undefined;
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
  size = 18,
  sx,
}: ProgressProps): React.JSX.Element {
  const tokens = useUiTokens();
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const resolvedTone = resolveAutoTone(clamped, tone);
  const strokeColor = tokens.tones[resolvedTone].solid;

  if (variant === "ring") {
    const stroke = 2.2;
    const r = (size - stroke) / 2;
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
          style={{ width: uiSize(size), height: uiSize(size), display: "block" }}
          viewBox={`0 0 ${String(size)} ${String(size)}`}
          aria-hidden="true"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={tokens.border.strong}
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={strokeColor}
            strokeWidth={stroke}
            strokeDasharray={c}
            strokeDashoffset={offset}
            strokeLinecap="round"
            transform={`rotate(-90 ${String(size / 2)} ${String(size / 2)})`}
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
            sx={{ fontSize: UI_TYPE.sm, color: tokens.text.secondary, fontWeight: UI_WEIGHT.medium }}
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
