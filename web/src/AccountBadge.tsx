import { cssTint, tokenVar } from "./ui/themes/variables";
import { uiSize, UI_TYPE } from "./ui/tokens/designTokens";
import { Chip } from "@mui/material";

import type { AccountIdentity } from "./accountIdentity";
import { HintTooltip } from "./HintTooltip";

/** Passive metadata; the enclosing session/call keeps the touch target. */
export function AccountBadge({ account }: { account: AccountIdentity }): React.JSX.Element {
  return <HintTooltip title={account.description}>
    <Chip label={account.short} aria-label={account.description} size="small" data-account-badge={account.id ?? "unknown"}
      sx={{
        height: uiSize(18), maxWidth: "8rem", minWidth: 0, flexShrink: 0,
        fontSize: UI_TYPE.xs, border: "1px solid transparent", boxShadow: "none",
        color: "text.secondary",
        bgcolor: (theme) => cssTint(tokenVar("text.secondary"), theme.palette.mode === "dark" ? 0.22 : 0.14),
        "& .MuiChip-label": { px: uiSize(6), overflow: "hidden", textOverflow: "ellipsis" },
      }} />
  </HintTooltip>;
}
