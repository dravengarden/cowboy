import { InputBase, type InputBaseProps } from "@mui/material";
import { uiFocusControlSx, uiFocusTransition } from "../primitives/focusStyles";
import { useUiTokens } from "../primitives/useUiTokens";
import {
  UI_BORDER,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_SPACE,
  UI_TOUCH_TARGET,
  UI_TYPE,
  uiSize,
} from "../tokens/designTokens";

export type WidgetDensity = "compact" | "touch";

/** Physical touch text minimum: a focused input must not zoom the iOS page. */
const TOUCH_FIELD_FONT = "16px";

export interface WidgetFieldProps extends Omit<InputBaseProps, "size"> {
  density?: WidgetDensity | undefined;
  ariaLabel: string;
}

export function WidgetField({
  density = "compact",
  ariaLabel,
  inputProps,
  sx,
  ...props
}: WidgetFieldProps) {
  const tokens = useUiTokens();
  const touch = density === "touch";
  return (
    <InputBase
      fullWidth
      autoComplete="off"
      {...props}
      inputProps={{ "aria-label": ariaLabel, ...inputProps }}
      data-ui-widget-field=""
      sx={[
        {
          boxSizing: "border-box",
          minWidth: 0,
          minHeight: touch ? `${UI_TOUCH_TARGET.frequent}px` : uiSize(28),
          px: touch ? `${UI_SPACE.sm}px` : uiSize(UI_SPACE.sm),
          py: touch ? `${UI_SPACE.xs}px` : uiSize(UI_SPACE.xs),
          border: UI_BORDER.subtle,
          borderRadius: touch ? `${UI_RADIUS.control - 1}px` : uiSize(UI_RADIUS.control - 1),
          bgcolor: tokens.surface.subtle,
          color: tokens.text.primary,
          fontFamily: UI_FONT_FAMILY.ui,
          fontSize: touch ? TOUCH_FIELD_FONT : UI_TYPE.base,
          lineHeight: 1.4,
          transition: uiFocusTransition(),
          "& .MuiInputBase-input": {
            fontFamily: "inherit",
            fontSize: "inherit",
            lineHeight: "inherit",
            p: 0,
            height: "auto",
            minWidth: 0,
          },
          "&.Mui-disabled, & .MuiInputBase-input.Mui-disabled": {
            color: tokens.text.muted,
            WebkitTextFillColor: tokens.text.muted,
            opacity: 1,
          },
          "&:focus-within": { borderColor: tokens.border.focus, ...uiFocusControlSx() },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    />
  );
}
