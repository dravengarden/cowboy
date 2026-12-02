import { Close, CloudUpload, Refresh, Send, Undo } from "@mui/icons-material";
import {
  alpha,
  Box,
  CircularProgress,
  IconButton,
  keyframes,
  Paper,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { attachmentTrayForSurface } from "../composer/attachmentPresentation";
import { haptic, importantHaptic } from "../haptic";
import {
  canReturnFromPendingRow,
  homeForOrigin,
  pendingSyncAppearance,
  returnLabelForHome,
} from "../localFirstDelivery";
import { MessagePreview } from "../MessagePreview";
import { mobilePendingRowMinHeight } from "../mobileComposerPrimitives";
import { QueuedAttachmentChips } from "../QueuedAttachmentChips";
import {
  activateDraft,
  discardQueued,
  type QueuedMessage,
  retryQueued,
  returnFailedQueued,
  useConnected,
} from "../store";
import { desktopSize, glyphSize } from "../surface/desktopSize";

export const uploadPulse = keyframes`
  0%, 100% { opacity: 0.42; transform: translateY(0); }
  50% { opacity: 1; transform: translateY(-1px); }
`;

/** Optimistic draft/queue row shown immediately before the service confirms. */
export function OptimisticDraftRow({
  sessionId,
  kind,
  message,
}: {
  sessionId: string;
  kind: "queued" | "draft";
  message: QueuedMessage;
}): React.JSX.Element {
  const connected = useConnected();
  const appearance = pendingSyncAppearance(message.status, connected);
  const failed = appearance === "failed";
  const saving = appearance === "saving";
  const sending = appearance === "sending";
  const syncing = appearance === "syncing";
  const cmid = message.cmid ?? "";
  const previewText = message.text;
  const previewTray = attachmentTrayForSurface(message.attachments, previewText);
  const canReturn = failed && canReturnFromPendingRow(kind, message.origin);
  const returnHome = homeForOrigin(
    message.origin ?? (kind === "queued" ? "draft" : "composer"),
  );
  return (
    <Paper
      elevation={0}
      sx={(t) => ({
        p: 0.75,
        display: "flex",
        alignItems: "flex-start",
        minHeight: mobilePendingRowMinHeight,
        gap: 0.5,
        bgcolor: failed
          ? alpha(t.palette.error.main, 0.06)
          : saving || sending
            ? alpha(t.palette.primary.main, 0.05)
            : syncing
              ? alpha(t.palette.info.main, 0.06)
              : "background.paper",
        ...(failed && { borderLeft: `3px solid ${t.palette.error.main}` }),
      })}
    >
      {(saving || sending) && (
        <CircularProgress
          size={desktopSize(13)}
          thickness={5}
          sx={{ color: "primary.main", mt: 0.25, flexShrink: 0 }}
        />
      )}
      {syncing && (
        <CloudUpload
          aria-hidden
          sx={{
            fontSize: glyphSize(16),
            color: "info.main",
            mt: 0.25,
            flexShrink: 0,
            animation: `${uploadPulse} 1.4s ease-in-out infinite`,
            "@media (prefers-reduced-motion: reduce)": { animation: "none" },
          }}
        />
      )}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {previewText.trim() !== "" ? (
          <MessagePreview text={previewText} attachments={message.attachments} />
        ) : previewTray.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            📎 attachment
          </Typography>
        ) : null}
        {syncing && (
          <Typography variant="caption" sx={{ color: "info.main" }}>
            {connected ? "Waiting for Cowboy…" : "Waiting for connection…"}
          </Typography>
        )}
        {(saving || sending) && (
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {kind === "draft" || saving ? "Saving…" : "Sending…"}
          </Typography>
        )}
        {failed && (
          <Typography variant="caption" sx={{ color: "error.main" }}>
            {message.failure ?? "Couldn't reach Cowboy"}
          </Typography>
        )}
        {previewTray.length > 0 && (
          <QueuedAttachmentChips attachments={previewTray} />
        )}
      </Box>
      {kind === "draft" && !failed && !saving && !sending && (
        <Tooltip title="Send">
          <IconButton
            size="small"
            color="primary"
            aria-label="send draft"
            onClick={(): void => {
              haptic();
              void activateDraft(sessionId, message.id).catch(() => undefined);
            }}
          >
            <Send fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {failed && (
        <OptimisticFailedActions
          sessionId={sessionId}
          cmid={cmid}
          canReturn={canReturn}
          returnLabel={returnLabelForHome(returnHome)}
        />
      )}
    </Paper>
  );
}

function OptimisticFailedActions({
  sessionId,
  cmid,
  canReturn,
  returnLabel,
}: {
  sessionId: string;
  cmid: string;
  canReturn: boolean;
  returnLabel: string;
}): React.JSX.Element {
  return (
    <Stack direction="row" sx={{ flexShrink: 0 }}>
      <Tooltip title="Retry">
        <IconButton
          size="small"
          aria-label="retry send"
          onClick={(): void => {
            haptic();
            retryQueued(sessionId, cmid);
          }}
        >
          <Refresh fontSize="small" />
        </IconButton>
      </Tooltip>
      {canReturn && (
        <Tooltip title={returnLabel}>
          <IconButton
            size="small"
            aria-label={returnLabel}
            onClick={(): void => {
              haptic();
              void returnFailedQueued(sessionId, cmid).catch(() => undefined);
            }}
          >
            <Undo fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      <Tooltip title="Discard">
        <IconButton
          size="small"
          aria-label="discard"
          onClick={(): void => {
            importantHaptic();
            void discardQueued(sessionId, cmid).catch(() => undefined);
          }}
        >
          <Close fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}

