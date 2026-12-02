import { alpha, Box, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { fetchSessionInfoRaw } from "../api/sessionApi";
import type { SessionMeta } from "../protocol";
import type { SessionInfoPayload } from "../sessionOverview";
import { SessionOverviewRows } from "../SessionOverviewRows";

export {
  FolderActivityBadges,
  LoadingState,
  MovePickLabel,
  ScheduleBadge,
  ScheduleBadgeIcon,
  SessionProjectionBadge,
  SessionsSpotlight,
  type MovePickSubject,
} from "./SessionListBadges";

export function DesktopSessionInfoPanel({
  session,
}: {
  session: SessionMeta | null;
}): React.JSX.Element {
  const [info, setInfo] = useState<SessionInfoPayload | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!session) {
      setInfo(null);
      return undefined;
    }
    setInfo(null);
    setError(false);
    const ctrl = new AbortController();
    void fetchSessionInfoRaw(session.id, ctrl.signal)
      .then((response) =>
        response.ok
          ? (response.json() as Promise<SessionInfoPayload>)
          : Promise.reject(new Error("not found")),
      )
      .then(setInfo)
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => ctrl.abort();
  }, [session?.id]);

  return (
    <Box
      aria-label="Session information"
      sx={{
        minWidth: 0,
        p: 2,
        border: 1,
        borderColor: "divider",
        borderRadius: 2,
        bgcolor: (theme) => alpha(theme.palette.text.primary, 0.025),
      }}
    >
      <Typography variant="overline" color="text.secondary">
        Overview
      </Typography>
      {error ? (
        <Typography color="error" variant="body2" sx={{ mt: 1 }}>
          Couldn't load session info.
        </Typography>
      ) : !info ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Loading…
        </Typography>
      ) : (
        <SessionOverviewRows info={info} live={session} />
      )}
    </Box>
  );
}
