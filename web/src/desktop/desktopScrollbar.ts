import { tokenVar } from "../ui/themes/variables";
import { type SxProps, type Theme } from "@mui/material";

/**
 * Quiet, surface-owned scrollbar chrome for Desktop scroll regions.
 *
 * The transparent track prevents the operating-system gutter from reading as
 * a second panel, while the inset thumb remains discoverable without competing
 * with transcript status chips or session-row boundaries.
 */
export const desktopScrollbarSx = {
  scrollbarWidth: "thin",
  scrollbarColor: `${tokenVar("scrollbar.thumb")} ${tokenVar("scrollbar.track")}`,
  "&::-webkit-scrollbar": {
    width: 8,
    height: 8,
  },
  "&::-webkit-scrollbar-track": {
    backgroundColor: "transparent",
  },
  "&::-webkit-scrollbar-thumb": {
    backgroundColor: tokenVar("scrollbar.thumb"),
    backgroundClip: "padding-box",
    border: "2px solid transparent",
    borderRadius: 999,
    minHeight: 32,
  },
  "&:hover::-webkit-scrollbar-thumb": {
    backgroundColor: tokenVar("scrollbar.thumbHover"),
  },
} satisfies SxProps<Theme>;
