import RefreshRounded from "@mui/icons-material/RefreshRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import { Box, Stack, Typography } from "@mui/material";
import { mobileComposerPanelHeaderMinHeight } from "./mobileComposerPrimitives";
import { NetworkIconButton } from "./NetworkActionFeedback";
import { desktopSize, glyphSize } from "./surface/desktopSize";

export function ProviderQuotaStatusRow({
  displayName,
  details,
  activeTurn,
  desktop,
  refreshing = false,
  refresh,
}: {
  displayName: string;
  details: string;
  activeTurn: boolean;
  desktop: boolean;
  refreshing?: boolean;
  refresh?: () => Promise<void>;
}): React.JSX.Element {
  return (
    <Stack
      data-provider-quota-status
      data-composer-stack-slot="quota"
      role="status"
      aria-live="polite"
      title={`${displayName} usage limit reached. ${
        activeTurn ? "This turn" : "Sending now"
      } may wait until the provider makes capacity available.`}
      direction="row"
      alignItems="center"
      spacing={0.75}
      sx={{
        flexShrink: 0,
        width: "100%",
        minWidth: 0,
        boxSizing: "border-box",
        px: desktop ? 1 : 1.5,
        minHeight: desktop ? desktopSize(28) : mobileComposerPanelHeaderMinHeight,
        ...(desktop && { borderBottom: 1, borderColor: "divider" }),
      }}
    >
      <WarningAmberRounded sx={{ fontSize: glyphSize(16), flexShrink: 0, color: "warning.main" }} />
      <Typography
        variant="caption"
        noWrap
        component="span"
        sx={{ flex: 1, minWidth: 0, color: "text.secondary" }}
      >
        <Box component="span" sx={{ color: "text.primary", fontWeight: 650 }}>
          {displayName}
        </Box>
        {` · ${details} · ${activeTurn ? "Waiting" : "Sending may wait"}`}
      </Typography>
      {refresh && (
        <NetworkIconButton
          aria-label="Refresh provider usage"
          size="small"
          reliableTouch
          networkAction={refresh}
          disabled={refreshing}
          sx={{
            flexShrink: 0,
            color: "text.secondary",
            width: desktop ? desktopSize(28) : 40,
            height: desktop ? desktopSize(28) : 40,
            "& .MuiSvgIcon-root": { fontSize: glyphSize(18) },
          }}
        >
          <RefreshRounded />
        </NetworkIconButton>
      )}
    </Stack>
  );
}
