import { Box, ButtonBase, Typography } from "@mui/material";
import { Keycap, UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../../ui";
import { tokenVar } from "../../ui/themes/variables";
import { ENTER_LABEL, MOD_LABEL } from "../../platform";
import { ModalStatusStrip } from "../../ui/workbench/Overlay";

export interface RunConfigApplyState {
  count: number;
  applying: boolean;
  discardArmed: boolean;
  error: string;
  onApply: () => void;
  onDiscard: () => void;
}

const applyKeys = `${MOD_LABEL}${ENTER_LABEL}`;
const actionSx = {
  display: "inline-flex",
  alignItems: "center",
  gap: uiSize(4),
  px: uiSize(8),
  minHeight: uiSize(24),
  borderRadius: `${UI_RADIUS.control}px`,
  border: `1px solid ${tokenVar("border.subtle")}`,
  bgcolor: tokenVar("surface.panel"),
  color: tokenVar("text.primary"),
  fontSize: UI_TYPE.sm,
  fontWeight: UI_WEIGHT.strong,
  flexShrink: 0,
  "&:hover": { bgcolor: tokenVar("element.hover") },
  "&.Mui-disabled": { opacity: 0.5 },
} as const;

function RunConfigApplyBar({
  count,
  applying,
  discardArmed,
  error,
  onApply,
  onDiscard,
}: RunConfigApplyState) {
  return (
    <Box
      data-config-apply-bar
      sx={{
        display: "flex",
        gap: uiSize(8),
        alignItems: "center",
        flexWrap: "wrap",
        minWidth: 0,
        flex: "1 1 auto",
      }}
    >
      <Typography
        role="status"
        sx={{
          flex: 1,
          minWidth: 0,
          fontSize: UI_TYPE.sm,
          fontWeight: UI_WEIGHT.medium,
          color: tokenVar(error || discardArmed ? "status.error.fg" : "status.warning.fg"),
        }}
      >
        {error ||
          (discardArmed
            ? "Unsaved changes · Esc again discards them"
            : `${count} unsaved ${count === 1 ? "change" : "changes"} · the agent keeps its current settings until you apply`)}
      </Typography>
      {count > 0 && (
        <>
          <ButtonBase disabled={applying} onClick={onDiscard} sx={actionSx}>
            Discard
          </ButtonBase>
          <ButtonBase
            disabled={applying}
            onClick={onApply}
            data-leader-key="s"
            sx={{
              ...actionSx,
              bgcolor: tokenVar("accent.solid"),
              borderColor: tokenVar("accent.solid"),
              color: tokenVar("accent.onSolid"),
              "&:hover": { bgcolor: tokenVar("accent.solidHover") },
            }}
          >
            {applying ? "Applying…" : "Apply"}
            <Keycap
              keys={applyKeys}
              surface="onSolid"
              size="xs"
              state={applying ? "inactive" : "available"}
            />
          </ButtonBase>
        </>
      )}
    </Box>
  );
}

export function RunConfigFooter({ apply }: { apply?: RunConfigApplyState | undefined }) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexShrink: 0 }}>
      <ModalStatusStrip omit={["Replace / Fork", "Apply", "Discard"]} />
      {apply && (
        <Box
          sx={{
            px: uiSize(12),
            py: uiSize(6),
            borderTop: `1px solid ${tokenVar("border.subtle")}`,
            bgcolor: tokenVar("surface.panel"),
          }}
        >
          <RunConfigApplyBar {...apply} />
        </Box>
      )}
    </Box>
  );
}
