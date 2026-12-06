import { Box, Button, Typography } from "@mui/material";
import type { SessionMeta } from "./protocol";
import { sessionIsWorking } from "./trashModel";
import { useNavbarAtBottom } from "./navbarSettings";
import { Sheet } from "./Sheet";
import { Kbd, useConfirmEnter } from "./Kbd";
import { ENTER_LABEL, MOD_LABEL } from "./platform";

/** Desktop always confirms; background work or pinned workers require permanent deletion. */
export function DeleteSessionShell({
  session,
  forcePermanent = false,
  onClose,
  onStopAndTrash,
  onDeletePermanently,
}: {
  session: SessionMeta | null;
  forcePermanent?: boolean;
  onClose: () => void;
  onStopAndTrash: () => void;
  onDeletePermanently: () => void;
}): React.JSX.Element | null {
  // Hooks before the early return (rules of hooks).
  const navbarAtBottom = useNavbarAtBottom();
  const turnRunning = !forcePermanent && session?.status === "busy";
  const permanent = session !== null &&
    (forcePermanent || (!turnRunning && sessionIsWorking(session)));
  const pinnedWithoutKnownTasks = permanent &&
    (forcePermanent || (session.worker_pinned === true && (session.background_tasks ?? 0) === 0));
  useConfirmEnter(
    session !== null,
    permanent ? onDeletePermanently : onStopAndTrash,
  );
  if (!session) return null;
  return (
    <Sheet
      forceSheet={navbarAtBottom}
      open
      onClose={onClose}
      title={permanent
        ? "Delete this session permanently?"
        : turnRunning
        ? "Stop this session and move it to Trash?"
        : "Move this session to Trash?"}
      mobileDismiss="none"
      actions={
        <>
          <Button onClick={onClose} color="inherit">
            Cancel
            <Kbd keys="Esc" />
          </Button>
          {!permanent
            ? (
              <Button
                onClick={onStopAndTrash}
                color="error"
                variant="contained"
              >
                {turnRunning ? "Stop and move to Trash" : "Move to Trash"}
                <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
              </Button>
            )
            : (
              <Button
                onClick={onDeletePermanently}
                color="error"
                variant="contained"
              >
                Delete permanently
                <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
              </Button>
            )}
        </>
      }
    >
      {/* Name what is being removed: the title alone can be ambiguous, so
          the project it belongs to follows it. */}
      <Box
        data-delete-session-name
        sx={{ mb: 1.5, px: 1.5, py: 1, borderRadius: 2, bgcolor: "action.hover", minWidth: 0 }}
      >
        <Typography variant="body1" noWrap title={session.title} sx={{ fontWeight: 600 }}>
          {session.title || "Untitled session"}
        </Typography>
        {session.workspace_name && (
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
            {session.workspace_name}
          </Typography>
        )}
      </Box>
      <Typography variant="body2" color="text.secondary">
        {turnRunning
          ? "Its current turn is cancelled. The session then moves to Trash, where it can be restored with its transcript and worktree."
          : pinnedWithoutKnownTasks
          ? "Its worker still has background work or has not reported task state, so it cannot wait in Trash. Deleting it now stops the worker and removes the transcript. This cannot be undone."
          : permanent
          ? "It is still running background work, which cannot wait in Trash. Deleting it now stops that work and removes the transcript. This cannot be undone."
          : "The session moves to Trash, where it can be restored with its transcript and worktree."}
      </Typography>
    </Sheet>
  );
}
