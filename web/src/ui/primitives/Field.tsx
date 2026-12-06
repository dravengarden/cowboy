import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import {
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TOUCH_TARGET,
  type UiDensity,
  uiSize,
  UI_TYPE,
} from "../tokens/designTokens";
import { Keycap } from "./Keycap";
import { useUiTokens } from "./useUiTokens";

export interface FieldProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string | undefined;
  ariaLabel?: string | undefined;
  leading?: ReactNode | undefined;
  trailing?: ReactNode | undefined;
  shortcut?: string | undefined;
  density?: UiDensity | undefined;
  mono?: boolean | undefined;
  multiline?: boolean | undefined;
  rows?: number | undefined;
  disabled?: boolean | undefined;
  onKeyDown?:
    | ((event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void)
    | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Crisp unified input & search primitive without heavy MUI outline wobble.
 * Respects touch ≥16px font floor to prevent iOS Safari focus auto-zoom.
 */
export function Field({
  value,
  onChange,
  placeholder,
  ariaLabel,
  leading,
  trailing,
  shortcut,
  density = "compact",
  mono = false,
  multiline = false,
  rows = 3,
  disabled = false,
  onKeyDown,
  sx,
}: FieldProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isTouch = density === "touch";

  const sharedInputStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    width: "100%",
    border: 0,
    outline: "none",
    background: "transparent",
    color: tokens.text.primary,
    fontFamily: mono ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
    fontSize: isTouch ? UI_TYPE.xl : UI_TYPE.base,
    lineHeight: 1.45,
    padding: multiline ? `${uiSize(6)} 0` : 0,
    resize: "none",
  };

  return (
    <Box
      data-ui-field=""
      sx={[
        {
          display: "flex",
          alignItems: multiline ? "flex-start" : "center",
          gap: uiSize(8),
          minHeight: multiline
            ? undefined
            : isTouch
              ? `${String(UI_TOUCH_TARGET.frequent)}px`
              : uiSize(28),
          px: uiSize(10),
          py: multiline ? uiSize(4) : 0,
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.surface.subtle,
          border: `1px solid ${tokens.border.strong}`,
          color: tokens.text.secondary,
          opacity: disabled ? 0.5 : 1,
          transition: `border-color ${UI_MOTION.fast}, box-shadow ${UI_MOTION.fast}, background-color ${UI_MOTION.fast}`,
          "&:focus-within": {
            bgcolor: tokens.surface.panel,
            borderColor: tokens.border.focus,
            boxShadow: `0 0 0 2px ${tokens.accent.focusHalo}`,
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {leading ? (
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            flexShrink: 0,
            pt: multiline ? uiSize(7) : 0,
          }}
        >
          {leading}
        </Box>
      ) : null}
      {multiline ? (
        <textarea
          value={value}
          rows={rows}
          disabled={disabled}
          aria-label={ariaLabel ?? placeholder}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          style={sharedInputStyle}
        />
      ) : (
        <input
          type="text"
          value={value}
          disabled={disabled}
          aria-label={ariaLabel ?? placeholder}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          style={sharedInputStyle}
        />
      )}
      {shortcut && !value ? <Keycap keys={shortcut} size="xs" /> : null}
      {trailing}
    </Box>
  );
}
