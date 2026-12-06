import { CloseRounded } from "@mui/icons-material";
import type { SxProps, Theme } from "@mui/material";
import { uiSize } from "../tokens/designTokens";
import { Action } from "./Action";

export interface CloseActionProps {
  onClick: () => void;
  /** What closes, for the accessible name (`Close settings`). */
  subject?: string | undefined;
  /** Keyboard slot; `Esc` everywhere except surfaces with their own close chord. */
  shortcut?: string | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * The one Close control (FOCUS.md "Close"): a bordered secondary button with
 * the × glyph and its keycap, never a word. Every modal, panel, flyout and
 * inspector uses it so close looks and behaves the same everywhere.
 */
export function CloseAction({
  onClick,
  subject,
  shortcut = "Esc",
  sx,
}: CloseActionProps): React.JSX.Element {
  return (
    <Action
      variant="secondary"
      icon={<CloseRounded sx={{ fontSize: uiSize(13.5) }} />}
      shortcut={shortcut}
      ariaLabel={subject ? `Close ${subject}` : "Close"}
      onClick={onClick}
      sx={[{ px: uiSize(6), gap: uiSize(4) }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}
    />
  );
}
