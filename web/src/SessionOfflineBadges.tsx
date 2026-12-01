import { desktopSize, glyphSize } from "./surface/desktopSize";
import CloudOffOutlined from "@mui/icons-material/CloudOffOutlined";
import CloudUploadOutlined from "@mui/icons-material/CloudUploadOutlined";
import {
  Box,
  ButtonBase,
  CircularProgress,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import {
  useCachedTailSessions,
  useSessionObligations,
  useSyncStatus,
} from "./store";
import { requestSyncSheet } from "./syncSheetRequest";
import {
  relativeAge,
  SYNC_PRESENTATION_DEBOUNCE_MS,
  syncStatusLabel,
  syncStatusTone,
} from "./syncStatus";

// Session-list chrome for the offline-first contract
// (docs/offline-first-sync.md §User experience, "Sessions drawer"). Every
// element here sits on the Mobile swipe path, so it is paint-only: no
// transform, no shadow, no work on finger-down.

/** Pending offline sends only; held messages are handled at the next send. */
export function SessionObligationBadgeView(
  { pending }: { pending: number },
): React.JSX.Element | null {
  if (pending === 0) return null;
  const label = `${pending} ${
    pending === 1 ? "message waits" : "messages wait"
  } to send`;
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
          color: "info.main",
        }}
      >
        {/* Inline on the project line: sized by its caption, never taller.
            The cloud reaches the viewBox edge and an em size lands on a
            fractional pixel, so the default clip shaved its right side on iOS. */}
        <CloudUploadOutlined sx={{ fontSize: "1.25em", overflow: "visible" }} />
        <Typography variant="caption" sx={{ lineHeight: 1 }}>{pending}</Typography>
      </Box>
    </Tooltip>
  );
}

export function SessionObligationBadge(
  { sessionId }: { sessionId: string },
): React.JSX.Element | null {
  const { pending } = useSessionObligations(sessionId);
  return <SessionObligationBadgeView pending={pending} />;
}

export function SessionCacheGlyphView(
  { visible }: { visible: boolean },
): React.JSX.Element | null {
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
export function SessionCacheGlyph(
  { sessionId, active }: { sessionId: string; active: boolean },
): React.JSX.Element | null {
  const status = useSyncStatus();
  const cached = useCachedTailSessions();
  return (
    <SessionCacheGlyphView
      visible={!active && status.phase !== "live" && !cached.has(sessionId)}
    />
  );
}

/** The sessions drawer's own connection line while the Hub is not live: the
 * phase, when the list was last synced, and a tap into the connection sheet.
 * The floating pill hides while the drawer is open, so this is the single
 * indicator on that surface. It waits out the presentation debounce so a
 * reconnect blip never flashes it. */
export function SessionsSyncedCaption(): React.JSX.Element | null {
  const status = useSyncStatus();
  const [now, setNow] = useState(() => Date.now());
  const live = status.phase === "live";
  useEffect(() => {
    if (live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [live, status.since]);
  if (live || now - status.since < SYNC_PRESENTATION_DEBOUNCE_MS) return null;
  const age = relativeAge(status.lastLiveAt, now);
  const label = syncStatusLabel(status, now) ?? "Reconnecting…";
  const tone = syncStatusTone(status.phase);
  const busy = status.phase === "connecting" || status.phase === "waiting";
  return (
    <ButtonBase
      role="status"
      aria-live="polite"
      onClick={requestSyncSheet}
      sx={{
        display: "flex",
        width: "100%",
        justifyContent: "flex-start",
        alignItems: "center",
        gap: 0.75,
        px: 2,
        py: 0.75,
        textAlign: "left",
        color: `${tone}.main`,
      }}
    >
      {busy
        ? <CircularProgress size={desktopSize(12)} color="inherit" thickness={5} />
        : <CloudOffOutlined sx={{ fontSize: glyphSize(15), flexShrink: 0 }} />}
      <Typography variant="caption" sx={{ fontWeight: 600 }}>
        {label}
      </Typography>
      <Typography
        variant="caption"
        sx={{ color: "text.secondary", minWidth: 0 }}
        noWrap
      >
        {age === null ? "· list may be out of date" : `· list from ${age}`}
      </Typography>
    </ButtonBase>
  );
}
