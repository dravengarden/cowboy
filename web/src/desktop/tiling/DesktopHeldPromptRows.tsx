import { Box, Stack } from "@mui/material";
import { ConfirmSheet } from "../../Sheet";
import { uiSize } from "../../ui";
import { DesktopHoldUnconfirmedNotice } from "../DesktopShellResilienceHost";
import { useHeldPromptRows } from "./useStageResilience";

export function DesktopHeldPromptRows({ sessionId }: { sessionId: string }) {
  const rows = useHeldPromptRows(sessionId);
  if (!rows.rows.length && !rows.discard) return null;
  return (
    <Stack
      data-cockpit-held-deliveries={sessionId}
      gap={uiSize(4)}
      sx={{ maxHeight: "32%", overflow: "auto", flexShrink: 0, p: uiSize(5) }}
    >
      {rows.rows.map((row) => (
        <Box key={row.id} data-cockpit-held-row={row.id} tabIndex={-1}>
          <DesktopHoldUnconfirmedNotice
            message={row}
            reason="stalled"
            retry={() => rows.retry(row.id)}
            draft={() => rows.returnToDraft(row.id)}
            discard={() => rows.askDiscard(row.id)}
          />
        </Box>
      ))}
      <ConfirmSheet
        open={rows.discard !== null}
        onClose={rows.cancelDiscard}
        title="Discard unconfirmed message?"
        confirm={{ label: "Discard", color: "error", onConfirm: rows.confirmDiscard }}
      >
        This removes the selected local unconfirmed delivery, not a server-accepted message.
      </ConfirmSheet>
    </Stack>
  );
}
