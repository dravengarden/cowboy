import { tokenVar } from "../ui/themes/variables";
import { uiSize } from "../ui/tokens/designTokens";
import { SIDEBAR_CHILD_PEEK_WRAP_QUERY } from "../sessions/sessionListRowStyles";

/** Only the row hosting the short-lived editor changes layout. Keep its
 * leading glyphs and the list's row measurements; release the parts of the
 * title lane normally reserved for secondary detail and row actions. */
export const sidebarRenameLayoutSx = {
  "& > [data-ui-inline-editing]": {
    "& [data-rename-row-slot], & [data-rename-lane]": {
      flex: "1 1 0",
      minWidth: 0,
    },
    "& [data-rename-row-slot]": {
      height: `var(--sidebar-rename-slot-height, ${uiSize(22)})`,
      overflow: "visible",
    },
    "& [data-rename-yield], & [data-session-jump-label], & [data-desktop-folder-trailing]": {
      display: "none",
    },
    "&[data-desktop-folder-row]": { "--sidebar-rename-slot-height": uiSize(26) },
    "&[data-session-child-row] [data-rename-row-slot]": {
      // The attached child's 24px More target owns the normal content
      // height. Match it, including the existing narrow-row fold rule.
      height: uiSize(24),
      "@container sidebar-child-row (max-width: calc(10em + 8px))": {
        height: uiSize(20),
      },
    },
    // Peek normally reserves a second line on narrow attached-child rows.
    // Keep that line's height, but surrender its paint and hit targets;
    // on wider rows the host disappears entirely to release its width.
    "&[data-session-child-row] > [data-sidebar-peek-host]": {
      [SIDEBAR_CHILD_PEEK_WRAP_QUERY]: {
        display: "inline-flex",
        visibility: "hidden",
        pointerEvents: "none",
      },
    },
    // A session's two existing lines (22 + 2 gap + 18 facts) become one
    // framed editor. Keep the facts line's reservation, but not its paint
    // or hit targets, while the field and its own footer occupy that space.
    "&:has([data-rename-row-slot]):has([data-desktop-row-facts])": {
      "--sidebar-rename-frame-height": uiSize(42),
      "--sidebar-rename-direction": "column",
      "--sidebar-rename-actions-height": uiSize(16),
      "--sidebar-rename-actions-border": `1px solid ${tokenVar("border.subtle")}`,
      "--sidebar-rename-caption": "inline",
      "& [data-desktop-row-facts]": { visibility: "hidden", pointerEvents: "none" },
    },
  },
} as const;
