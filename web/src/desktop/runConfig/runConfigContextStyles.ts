import type { SxProps, Theme } from "@mui/material";
import { tokenVar } from "../../ui/themes/variables";
import {
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "../../ui/tokens/designTokens";
import { desktopItemFocusBoxShadow } from "../DesktopEmbeddedControl";

const icon = { fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm };

/** Only the inline Desktop picker in Run Config is dense. Its shared
 * SessionContextSettings still owns linking, provenance and fork state. */
export const runConfigContextSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  flex: "1 0 auto",
  minWidth: 0,
  "& [data-session-context]": { display: "flex", flexDirection: "column", flex: 1 },
  "& [data-session-context] > .MuiStack-root:not([data-session-provenance-list])": {
    flex: 1,
    gap: uiSize(8),
    minHeight: 0,
  },
  // The real disclosure remains the owner of the form (and of any pending
  // switch). The pinned card invokes this exact button, so an open form,
  // handed-off session, or disabled disclosure retains its existing rules.
  "&:not(:has([data-context-workbench='split'])) [data-session-new-from-section] > button[aria-expanded]":
    { display: "none" },
  "& [data-session-new-from-section] > button[aria-expanded]": {
    minHeight: uiSize(24),
    fontSize: UI_TYPE.sm,
    "& .MuiSvgIcon-root": icon,
  },
  "&:not(:has([data-context-workbench='split']))": {
    flex: "1 0 0",
    minHeight: uiSize(220),
    // The shared workbench's split attribute is absent when collapsed.
    // The unmarked wrapper around the real LinkedSessions must grow too.
    "& [data-session-context] > .MuiStack-root > .MuiBox-root:has(> [data-context-links]), & [data-context-links], & [data-context-picker-inline]":
      { display: "flex", flexDirection: "column", flex: 1, minHeight: 0, alignItems: "stretch" },
    "& [data-session-new-from-section]:has(> button[aria-expanded='false']:only-child)": {
      display: "none",
    },
    "& [data-context-choices]": { flex: 1, height: "auto", minHeight: uiSize(160) },
  },
  "& [data-context-picker-inline]": {
    "& .MuiChip-root": {
      height: uiSize(20),
      fontSize: UI_TYPE.xs,
      borderRadius: `${UI_RADIUS.inset}px`,
      "& .MuiSvgIcon-root": icon,
    },
    "& .MuiButton-root": { minHeight: uiSize(24), fontSize: UI_TYPE.xs },
    "& [data-context-choices] .MuiFormControl-root": {
      mb: uiSize(6),
      "& .MuiInputBase-root": {
        fontSize: UI_TYPE.md,
        minHeight: uiSize(28),
        borderRadius: `${UI_RADIUS.control}px`,
        pl: uiSize(8),
        pr: uiSize(26),
        "& .MuiInputBase-input": { py: uiSize(5), minWidth: 0 },
        "& .MuiSvgIcon-root": icon,
        "& .MuiInputAdornment-root": { mr: uiSize(4) },
        "& .MuiOutlinedInput-notchedOutline": { borderColor: tokenVar("border.subtle") },
        "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
          borderColor: tokenVar("accent.solid"),
          borderWidth: 1,
        },
        // The picker already owns / (search) in its tree; this cap is part
        // of the shared input's chrome, not a second search target.
        "&:focus-within::after": { opacity: 0.5 },
        "&::after": {
          content: '"/"',
          position: "absolute",
          right: uiSize(6),
          top: "50%",
          transform: "translateY(-50%)",
          pointerEvents: "none",
          display: "grid",
          placeItems: "center",
          width: uiSize(14),
          height: uiSize(14),
          borderRadius: `${UI_RADIUS.inset}px`,
          border: `1px solid ${tokenVar("keycap.border")}`,
          bgcolor: tokenVar("keycap.bg"),
          color: tokenVar("keycap.fg"),
          fontFamily: UI_FONT_FAMILY.mono,
          fontWeight: UI_WEIGHT.strong,
          fontSize: UI_TYPE.xs,
          lineHeight: 1,
        },
      },
    },
    "& [data-context-choices] > .MuiStack-root > .MuiBox-root": {
      borderRadius: `${UI_RADIUS.control}px`,
      borderColor: tokenVar("border.subtle"),
    },
    "& [role='tree']": { p: uiSize(3) },
    "& [data-session-destination-row]": {
      minHeight: uiSize(27),
      py: uiSize(3),
      px: uiSize(6),
      my: 0,
      gap: uiSize(4),
      borderRadius: `${UI_RADIUS.inset}px`,
      "&::before": { display: "none" },
      "& > span:first-of-type": { width: uiSize(16) },
      "& .MuiSvgIcon-root": { ...icon, flexShrink: 0 },
      "& .MuiTypography-body2": { fontSize: UI_TYPE.md, fontWeight: UI_WEIGHT.medium },
      "& .MuiTypography-caption": { fontSize: UI_TYPE.xs },
      "&[aria-selected='true']": { bgcolor: tokenVar("accent.bg") },
      "&:focus-visible": { boxShadow: desktopItemFocusBoxShadow },
    },
    // Retain project, Machine and account facts on the same line as the
    // title. Both sides may truncate when the fork editor shares this pane.
    "& [data-session-destination-session] > .MuiStack-root": {
      flexDirection: "row",
      alignItems: "center",
      gap: uiSize(6),
      "& > .MuiStack-root:first-of-type": { flex: "1 1 0", minWidth: 0 },
      "& > .MuiStack-root:last-of-type": {
        flex: "0 1 auto",
        maxWidth: "42%",
        minWidth: 0,
        overflow: "hidden",
      },
      "& .MuiChip-root": { flexShrink: 1, minWidth: 0 },
    },
    "& [role='tree'] .MuiStack-root": { "& > *": { ml: 0 }, gap: uiSize(4) },
  },
};
