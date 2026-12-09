import CloudOffOutlined from "@mui/icons-material/CloudOffOutlined";
import CloudUploadOutlined from "@mui/icons-material/CloudUploadOutlined";
import { Box, Tooltip, Typography } from "@mui/material";
import { glyphSize } from "./surface/desktopSize";

// Session-list chrome for the offline-first contract
// (docs/offline-first-sync.md §User experience, "Sessions drawer"). Every
// element here sits on the Mobile swipe path, so it is paint-only: no
// transform, no shadow, no work on finger-down.

/** Pending offline sends only; held messages are handled at the next send. */

export function SessionObligationBadgeView({
  pending,
}: {
  pending: number;
}): React.JSX.Element | null {
  if (pending === 0) return null;
  const label = `${pending} ${pending === 1 ? "message waits" : "messages wait"} to send`;
  return (
    <Tooltip title={label}>
      <Box
        role="img"
        aria-label={label}
        sx={{
          display: "inline-flex",
          gap: 0.25,
          alignItems: "center",
          flexShrink: 0,
          color: "var(--cb-accent-fg)",
        }}
      >
        {/* Inline on the project line: sized by its caption, never taller.
            The cloud reaches the viewBox edge and an em size lands on a
            fractional pixel, so the default clip shaved its right side on iOS. */}
        <CloudUploadOutlined sx={{ fontSize: "1.25em", overflow: "visible" }} />
        <Typography variant="caption" sx={{ lineHeight: 1 }}>
          {pending}
        </Typography>
      </Box>
    </Tooltip>
  );
}

export function SessionCacheGlyphView({ visible }: { visible: boolean }): React.JSX.Element | null {
  if (!visible) return null;
  return (
    <Tooltip title="Not cached on this device" enterDelay={300}>
      <CloudOffOutlined
        aria-label="Not cached on this device"
        sx={{ fontSize: glyphSize(15), flexShrink: 0, color: "text.disabled" }}
      />
    </Tooltip>
  );
}

/** Marks a session whose transcript this device has not cached while the Hub
 * cannot be reached, so the user knows before tapping it. */
