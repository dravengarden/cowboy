import type { SxProps, Theme } from "@mui/material";
import { uiSize } from "../../ui";

/** The closed workbench gives its entire reader to the link tree. */
export const runConfigContextSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  flex: "1 0 auto",
  minWidth: 0,
  "& [data-session-context]": { display: "flex", flexDirection: "column", flex: 1 },
  "&:not(:has([data-context-workbench='split']))": {
    flex: "1 0 0",
    minHeight: uiSize(220),
    "& [data-session-context] > .MuiStack-root, & [data-session-context] > .MuiStack-root > .MuiBox-root:has(> [data-context-links]), & [data-context-links], & [data-context-picker-inline]":
      { display: "flex", flexDirection: "column", flex: 1, minHeight: 0, alignItems: "stretch" },
    "& [data-context-choices]": { flex: 1, height: "auto", minHeight: uiSize(160) },
  },
  "& [data-session-new-from-section]:empty": { display: "none" },
};
