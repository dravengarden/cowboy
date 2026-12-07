import { UI_ICON, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";

/** Compact Desktop toolbar action: icon, optional label and an inline keycap.
 * Every dimension is root-relative so the whole control follows the global
 * font size; fixed pixel padding or hit boxes left the glyph scaling inside a
 * frame that did not. Shared by the prompt toolbar and the Queue/Draft row
 * editor so both bars read as one control family. */
export const desktopToolbarActionSx = {
  minWidth: 0,
  minHeight: uiSize(24),
  px: uiSize(6),
  py: uiSize(2),
  gap: uiSize(4),
  borderRadius: 1,
  textTransform: "none",
  whiteSpace: "nowrap",
  fontSize: UI_TYPE.sm,
  fontWeight: UI_WEIGHT.medium,
  "& .MuiSvgIcon-root": {
    fontSize: UI_ICON.sm,
    width: UI_ICON.sm,
    height: UI_ICON.sm,
  },
} as const;
