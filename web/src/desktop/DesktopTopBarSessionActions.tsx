import { cssTint, tokenVar } from "../ui/themes/variables";
import { Refresh, Schedule, Upgrade } from "@mui/icons-material";
import { Box, Button, Stack, Tooltip } from "@mui/material";
import { setProductSessionAlertHost } from "../auth/productSessionAlertHost";
import { setProductCapacityAlertHost } from "../capacity/productCapacityAlertHost";
import { DesktopBranchSwitcherTrigger } from "../LineageBranchSwitcher";
import type { sessionProviderUpdate } from "../providerUpdateOffer";
import { LeaderKeycap } from "./commands/DesktopKeycap";
import { DESKTOP_TOPBAR_CONTROL_GAP, desktopSessionActionSx } from "./DesktopEmbeddedControl";
import { desktopEmbeddedControlIconSx } from "./DesktopEmbeddedIcon";
import { SessionActionLabel } from "./DesktopTopBarUsage";
import { ACTION_ICON_WIDTH_PX, type TopBarDensity } from "./topBarDensity";

export function DesktopTopBarAlerts(): React.JSX.Element {
  return (
    <>
      <Box
        data-product-capacity-alert-control
        sx={{
          display: "none",
          alignItems: "center",
          flexShrink: 0,
          "&:has([data-desktop-topbar-action='capacity'])": {
            display: "flex",
          },
          "& [data-product-capacity-alert-button]": {
            ...desktopSessionActionSx({ minWidth: 112 }),
            maxWidth: 172,
            color: "text.primary",
          },
        }}
      >
        <Box
          ref={setProductCapacityAlertHost}
          data-product-capacity-alert-host
          sx={{ display: "contents" }}
        />
      </Box>

      <Box
        data-product-session-alert-control
        sx={{
          display: "none",
          alignItems: "center",
          gap: 0.5,
          flexShrink: 0,
          "&:has([data-desktop-topbar-action='reauth'])": {
            display: "flex",
          },
          "& [data-product-session-alert-button]": {
            ...desktopSessionActionSx({ minWidth: 112 }),
            maxWidth: 172,
            color: "text.primary",
          },
          "& [data-session-alert-tone='warning'] .MuiButton-startIcon": {
            color: "warning.main",
          },
          "& [data-session-alert-tone='urgent'] .MuiButton-startIcon": {
            color: "error.main",
          },
        }}
      >
        <Box
          ref={setProductSessionAlertHost}
          data-product-session-alert-host
          sx={{ display: "contents" }}
        />
        <LeaderKeycap leaderKey="TA" />
      </Box>
    </>
  );
}

export function DesktopTopBarSessionActions({
  sessionId,
  session,
  providerUpdate,
  updateTooltip,
  updateOpen,
  reloadOpen,
  density,
  onOpenUpdate,
  onOpenReload,
  showReload = true,
}: {
  sessionId: string;
  session: { id: string } | undefined;
  providerUpdate: ReturnType<typeof sessionProviderUpdate>;
  updateTooltip: string;
  updateOpen: boolean;
  reloadOpen: boolean;
  density: TopBarDensity;
  onOpenUpdate: () => void;
  onOpenReload: () => void;
  showReload?: boolean;
}): React.JSX.Element {
  return (
    <Stack
      data-desktop-session-actions
      direction="row"
      spacing={DESKTOP_TOPBAR_CONTROL_GAP}
      alignItems="center"
      sx={{ flexShrink: 0 }}
    >
      {providerUpdate && session && (
        <Tooltip title={updateTooltip}>
          <span>
            <Button
              data-desktop-item="topbar-update"
              data-desktop-topbar-action="update"
              data-provider-update-scheduled={providerUpdate.when_idle || undefined}
              size="small"
              color="info"
              variant="outlined"
              startIcon={
                providerUpdate.when_idle ? (
                  <Schedule sx={{ ...desktopEmbeddedControlIconSx(), color: "info.main" }} />
                ) : (
                  <Upgrade sx={{ ...desktopEmbeddedControlIconSx(), color: "info.main" }} />
                )
              }
              aria-label={
                providerUpdate.when_idle
                  ? `Provider update to ${providerUpdate.version} scheduled`
                  : `Update Provider to ${providerUpdate.version}`
              }
              onClick={onOpenUpdate}
              sx={{
                ...desktopSessionActionSx({
                  open: updateOpen,
                  minWidth: density === "full" ? 104 : ACTION_ICON_WIDTH_PX,
                }),
                color: "info.main",
                borderColor: cssTint(tokenVar("status.info.solid"), 0.45),
                bgcolor: cssTint(tokenVar("status.info.solid"), 0.08),
                "&:hover": {
                  borderColor: "info.main",
                  bgcolor: cssTint(tokenVar("status.info.solid"), 0.14),
                },
              }}
            >
              <SessionActionLabel
                label={providerUpdate.when_idle ? "Queued" : `Update ${providerUpdate.version}`}
                keyLabel="N"
                accent={updateOpen}
                available
                density={density}
              />
            </Button>
          </span>
        </Tooltip>
      )}

      {session !== undefined && <DesktopBranchSwitcherTrigger sessionId={sessionId} />}
      {showReload && <Tooltip title="Reload session runtime · keep history, queue, drafts, and configuration">
        <span>
          <Button
            data-desktop-item="topbar-reload"
            data-desktop-topbar-action="reload"
            data-desktop-reload
            size="small"
            color="inherit"
            variant="outlined"
            startIcon={
              <Refresh sx={{ ...desktopEmbeddedControlIconSx(), color: "text.secondary" }} />
            }
            disabled={session === undefined}
            aria-label="Reload session runtime"
            onClick={onOpenReload}
            sx={desktopSessionActionSx({
              open: reloadOpen,
              minWidth: density === "full" ? 90 : ACTION_ICON_WIDTH_PX,
            })}
          >
            <SessionActionLabel
              label="Reload"
              keyLabel="L"
              accent={reloadOpen}
              available={session !== undefined}
              density={density}
            />
          </Button>
        </span>
      </Tooltip>}
    </Stack>
  );
}
