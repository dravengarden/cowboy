import { cssTint, tokenVar } from "../ui/themes/variables";
import { Box, Typography } from "@mui/material";
import type { SessionMeta } from "../protocol";
import { SessionOverviewRows } from "../SessionOverviewRows";
import { useSessionInfo } from "./useSessionInfo";

export {
  FolderActivityBadges,
  LoadingState,
  type MovePickSubject,
  MovePickLabel,
  ScheduleBadge,
  ScheduleBadgeIcon,
  SessionProjectionBadge,
  SessionsSpotlight,
} from "./SessionListBadges";

export function DesktopSessionInfoPanel({
  session,
}: {
  session: SessionMeta | null;
}): React.JSX.Element {
  const { info, error } = useSessionInfo(session?.id);
  return (
    <Box
      aria-label="Session information"
      sx={{
        minWidth: 0,
        p: 2,
        border: 1,
        borderColor: "divider",
        borderRadius: 2,
        bgcolor: cssTint(tokenVar("text.primary"), 0.025),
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
