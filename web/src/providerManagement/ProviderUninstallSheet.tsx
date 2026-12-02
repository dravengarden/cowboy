import { ScrollEdges } from "@cowboy/app-shell";
import type { ProviderCatalogEntry } from "@cowboy/provider-ui";
import {
  Alert,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import type { ProviderUninstallOwner } from "../providerUninstallOwner";
import { ConfirmSheet } from "../Sheet";
import { desktopSize } from "../surface/desktopSize";
import type { useProviderManagementDialogs } from "../useProviderManagementDialogs";
import { absolutePurgeTime } from "./providerManagementCopy";

type UninstallSnapshot = ReturnType<typeof useProviderManagementDialogs>["uninstall"];
type ReadyUninstallValue = Extract<NonNullable<UninstallSnapshot["value"]>, { phase: "ready" }>;

export function ProviderUninstallSheet({
  uninstall,
  uninstallPlan,
  confirmActive,
  latestEntries,
  machineDisplayName,
  owner,
  onConfirm,
}: {
  uninstall: UninstallSnapshot;
  uninstallPlan: ReadyUninstallValue["plan"] | null;
  confirmActive: boolean;
  latestEntries: readonly ProviderCatalogEntry[];
  machineDisplayName: string | undefined;
  owner: ProviderUninstallOwner | undefined;
  onConfirm: () => void;
}): React.JSX.Element {
  return (
    <ConfirmSheet
      open={uninstallPlan !== null}
      onClose={() => owner?.close()}
      wide
      title={`Uninstall ${
        latestEntries.find((entry) => entry.provider_id === uninstallPlan?.plugin_id)?.manifest
          .display.name ?? "Provider"
      } from ${machineDisplayName ?? "Machine"}?`}
      confirm={{
        label: "Uninstall and remove sessions",
        cancelLabel: uninstall.busy === "confirm" ? "Close" : "Cancel",
        color: "error",
        disabled:
          Boolean(uninstall.busy) ||
          !uninstallPlan ||
          (Boolean(uninstallPlan.active_session_ids.length) && !confirmActive),
        startIcon:
          uninstall.busy === "confirm" ? (
            <CircularProgress size={desktopSize(16)} color="inherit" />
          ) : undefined,
        onConfirm: () => void onConfirm(),
      }}
    >
      {uninstallPlan ? (
        <Stack spacing={1.5} sx={{ pt: 0.5 }}>
          <Alert severity="warning">{uninstallPlan.warning}</Alert>
          {uninstall.error ? <Alert severity="error">{uninstall.error}</Alert> : null}
          {uninstall.busy === "confirm" ? (
            <Typography variant="caption">
              Uninstall was submitted. Closing this dialog does not cancel it.
            </Typography>
          ) : null}
          <Typography variant="body2">
            {uninstallPlan.affected_sessions.length - uninstallPlan.active_session_ids.length} idle
            and {uninstallPlan.active_session_ids.length} active session
            {uninstallPlan.affected_sessions.length === 1 ? "" : "s"} will leave ordinary Cowboy
            views immediately. Active turns are explicitly cancelled; they are not silently drained.
          </Typography>
          {uninstallPlan.affected_sessions.length > 0 ? (
            <Paper variant="outlined" sx={{ p: 1, maxHeight: 180, overflow: "auto" }}>
              <Stack spacing={0.5}>
                {uninstallPlan.affected_sessions.map((session) => (
                  <Typography key={session.id} variant="caption">
                    {session.title} · {session.status} · {session.id}
                  </Typography>
                ))}
              </Stack>
              <ScrollEdges />
            </Paper>
          ) : null}
          <Typography variant="body2" fontWeight={700}>
            Permanent purge deadline: {absolutePurgeTime(uninstallPlan.purge_after_ms)}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Until then Cowboy retains the affected transcripts, queued messages and drafts,
            attachments, session metadata, and exact runtime identifiers as soft-deleted data.
            Reinstalling does not automatically restore them; the deadline is absolute and is not
            extended by retries.
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Source projects, repositories, session worktrees, and files outside Cowboy's session
            database are not deleted. Cowboy Service authentication remains signed in, while this
            Machine's private credential projection is wiped.
          </Typography>
          {uninstallPlan.active_session_ids.length > 0 ? (
            <FormControlLabel
              control={
                <Checkbox
                  checked={confirmActive}
                  disabled={Boolean(uninstall.busy)}
                  onChange={(event) => owner?.setConfirmActive(event.target.checked)}
                />
              }
              label={`Stop and remove ${uninstallPlan.active_session_ids.length} active session${
                uninstallPlan.active_session_ids.length === 1 ? "" : "s"
              }`}
            />
          ) : null}
        </Stack>
      ) : null}
    </ConfirmSheet>
  );
}
