import { CloseRounded } from "@mui/icons-material";
import { ChromeAction } from "./ChromeAction";

export interface CloseActionProps {
  onClick: () => void;
  /** What closes, for the accessible name (`Close settings`). */
  subject?: string | undefined;
  /** Keyboard slot; `Esc` everywhere except surfaces with their own close chord. */
  shortcut?: string | undefined;
  /** False when the closing scope does not own focus (keycap goes inactive). */
  inScope?: boolean | undefined;
  disabled?: boolean | undefined;
}

/**
 * The one Close control (requirements L57): the standard chrome chip —
 * `ChromeAction`, same 24px height, radius, padding and keycap as every
 * other header control — with the × glyph and its key, never a word.
 */
export function CloseAction({
  onClick,
  subject,
  shortcut = "Esc",
  inScope,
  disabled,
}: CloseActionProps): React.JSX.Element {
  return (
    <ChromeAction
      label={subject ? `Close ${subject}` : "Close"}
      icon={<CloseRounded fontSize="inherit" />}
      shortcut={shortcut}
      inScope={inScope}
      disabled={disabled}
      onClick={onClick}
    />
  );
}
