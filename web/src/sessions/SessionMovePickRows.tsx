import { AccountTreeOutlined } from "@mui/icons-material";
import { Box } from "@mui/material";
import { ReliableListItemButton } from "../ReliableListItemButton";
import { Text, UI_BORDER, UI_ICON, UI_TYPE, UI_WEIGHT, uiSize } from "../ui";
import { uiHoverRow } from "../ui/primitives/hoverStyles";
import { useUiTokens } from "../ui/primitives/useUiTokens";
import { tokenVar } from "../ui/themes/variables";
import { MovePickLabel, type MovePickSubject } from "./SessionListChrome";

export const MOVE_CHEVRON_WIDTH = uiSize(26);

export function MovePickCurrentCaption() {
  return (
    <Text role="caption" tone="muted" sx={{ flexShrink: 0 }}>
      current
    </Text>
  );
}

export function MovePickRootRow({
  label,
  typed,
  onChoose,
}: {
  label: string | undefined;
  typed: string;
  onChoose: () => void;
}) {
  const tokens = useUiTokens();
  return (
    <ReliableListItemButton
      disableRipple
      data-move-pick-root
      data-session-list-main-row
      data-desktop-folder-row
      data-row-depth={0}
      aria-disabled={!label}
      onActivate={() => {
        if (label) onChoose();
      }}
      sx={{
        "--sidebar-row-indent": 0,
        opacity: label ? 1 : 0.5,
        cursor: label ? "pointer" : "default",
        ...(label && uiHoverRow(tokens, false)),
      }}
    >
      <Box
        sx={{ width: MOVE_CHEVRON_WIDTH, flexShrink: 0, display: "flex", justifyContent: "center" }}
      >
        {label && <MovePickLabel label={label} typed={typed} />}
      </Box>
      <AccountTreeOutlined sx={{ fontSize: UI_ICON.sm, color: tokenVar("text.muted") }} />
      <Text truncate weight={UI_WEIGHT.heading} sx={{ flex: 1, fontSize: UI_TYPE.sm }}>
        Top level
      </Text>
      {!label && <MovePickCurrentCaption />}
    </ReliableListItemButton>
  );
}

export function movePickRowStyles(subject: MovePickSubject) {
  return {
    "& [data-move-pick-dim='true']": { opacity: 0.5, cursor: "default" },
    "& [data-desktop-folder-row] [data-session-attention-inbox]": { pointerEvents: "none" },
    [`&& [data-desktop-item="${CSS.escape(subject.key)}"]`]: {
      opacity: 1,
      outline: `${UI_BORDER.dashed} !important`,
      outlineOffset: "-2px !important",
      bgcolor: "transparent !important",
      boxShadow: "none !important",
      transition: "none !important",
      "&::before": { display: "none" },
      pointerEvents: "none",
    },
  };
}
