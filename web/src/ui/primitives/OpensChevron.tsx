import { ChevronRightRounded } from "@mui/icons-material";
import { Box } from "@mui/material";
import { uiSize } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

/**
 * The one "opens a modal / inspector / detail" affordance (requirements L68):
 * a muted chevron-right at the trailing edge of the control. A downward caret
 * (▾) is reserved for true dropdowns that open in place.
 */
export function OpensChevron(): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      aria-hidden
      data-ui-opens=""
      sx={{
        display: "inline-flex",
        alignItems: "center",
        color: tokens.text.muted,
        flexShrink: 0,
        "& svg": { fontSize: uiSize(13) },
      }}
    >
      <ChevronRightRounded />
    </Box>
  );
}
