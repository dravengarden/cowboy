import { Box, Typography } from "@mui/material";
import type { SessionMeta } from "./protocol";
import { sessionIsWorking } from "./trashModel";
import { ConfirmSheet } from "./Sheet";
import { sessionTrashSubject, subSessionLabel } from "./sessions/sessionChildGroups";

/** Desktop always confirms; background work or pinned workers require permanent deletion. */
export function DeleteSessionShell({
  session,
  descendantCount = 0,
  forcePermanent = false,
  onClose,
  onStopAndTrash,
  onDeletePermanently,
}: {
  session: SessionMeta | null;
  descendantCount?: number;
  forcePermanent?: boolean;
  onClose: () => void;
  onStopAndTrash: () => void;
  onDeletePermanently: () => void;
}): React.JSX.Element | null {
  const turnRunning = !forcePermanent && session?.status === "busy";
  const permanent = session !== null &&
    (forcePermanent || (!turnRunning && sessionIsWorking(session)));
  const pinnedWithoutKnownTasks = permanent &&
    (forcePermanent || (session.worker_pinned === true && (session.background_tasks ?? 0) === 0));
  if (!session) return null;
  // Skipping Trash deletes the live session alone; a confirmed Trash move
  // is what establishes the durable batch.
  const subject = sessionTrashSubject(session.title, permanent ? 0 : descendantCount);
  return (
    <ConfirmSheet
      open
      onClose={onClose}
      title={permanent
        ? `Delete ${subject} permanently?`
        : turnRunning
        ? `Stop “${session.title || "Untitled session"}” and move it${descendantCount ? ` and its ${subSessionLabel(descendantCount)}` : ""} to Trash?`
        : `Move ${subject} to Trash?`}
      confirm={{
        label: permanent ? "Delete permanently" : turnRunning ? "Stop and move to Trash" : "Move to Trash",
        onConfirm: permanent ? onDeletePermanently : onStopAndTrash,
        color: "error",
        confirmProps: { "data-session-trash-confirm": "true" },
      }}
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
        {descendantCount > 0 && (permanent
          ? ` Its ${subSessionLabel(descendantCount)} will stay live.`
          : ` Its ${subSessionLabel(descendantCount)} move with it and can be restored together. All must be idle.`)}
      </Typography>
    </ConfirmSheet>
  );
}
