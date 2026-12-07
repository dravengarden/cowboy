import { KeyboardArrowDownRounded } from "@mui/icons-material";
import { Box } from "@mui/material";
import { UI_MOTION, uiSize } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

/**
 * The one dropdown affordance (requirements L68): a muted caret on every
 * trigger that drops a list down in place — choice menus, command menus,
 * overflow (`+N`), the Agents flyout. It turns over while the list is open.
 * Controls that open a modal use `OpensChevron` (›) instead.
 */
export function DropdownCaret({ open = false }: { open?: boolean | undefined }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      aria-hidden
      data-ui-dropdown-caret=""
      sx={{
        display: "inline-flex",
        alignItems: "center",
        color: tokens.text.muted,
        flexShrink: 0,
        ml: "-2px",
        transition: `transform ${UI_MOTION.fast}`,
        transform: open ? "rotate(180deg)" : "none",
        "& svg": { fontSize: uiSize(13.5), width: uiSize(13.5), height: uiSize(13.5) },
      }}
    >
      <KeyboardArrowDownRounded />
    </Box>
  );
}
