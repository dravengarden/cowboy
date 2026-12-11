import { Box, Typography } from "@mui/material";
import type { SessionActionPhase } from "./useSessionActionProgress";

export function sessionActionCanDismiss(phase: SessionActionPhase | null): boolean {
  return phase === null || phase === "waiting";
}

export function sessionActionStatusDetail(phase: SessionActionPhase | null): string | undefined {
  return phase === "waiting"
    ? "Unsent"
    : phase === "sending"
      ? "Sent"
      : phase === "preparing"
        ? "Preparing"
        : undefined;
}

/** Keep the live region mounted in the original confirmation. Busy belongs
 *  to the primary action, not this region: its announcement must not wait
 *  for the acknowledgement. */
export function SessionActionPhaseNotice({ phase }: { phase: SessionActionPhase | null }) {
  return (
    <Box role="status" aria-live="polite" data-session-action-phase={phase ?? undefined}>
      {phase && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.25 }}>
          {phase === "waiting"
            ? "Waiting for connection… This request has not been sent. You can cancel it safely."
            : phase === "sending"
              ? "Waiting for confirmation… The request has been sent and cannot be cancelled."
              : "Working on the request…"}
        </Typography>
      )}
    </Box>
  );
}
