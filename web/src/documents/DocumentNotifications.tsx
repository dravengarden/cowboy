import { Close, History } from "@mui/icons-material";
import { Alert, Button, IconButton, Snackbar, Tooltip } from "@mui/material";
import { useState, useSyncExternalStore } from "react";
import { UNDO_NOTICE_MS } from "../undoHistory";
import { MOBILE_NOTICE_BOTTOM } from "../floatingComposerGeometry";
import { undoEntry } from "../undoActions";
import { openUndoHistory } from "../UndoHistorySheet";
import { registerNotificationSink } from "../services/context";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize, useUiTokens } from "../ui";

interface Notice {
  id: number;
  message: string;
  /** Undo history entry this notice offers. */
  undoId?: string;
}
let notice: Notice | null = null;
let sequence = 0;
const listeners = new Set<() => void>();
function emit(): void {
  for (const listener of listeners) listener();
}
/** A transient message. Undoable changes use recordUndo (undoActions.ts),
 *  which keeps them in Undo history after this notice disappears. */
export function documentNotice(message: string): void {
  showNotice(message);
}
registerNotificationSink(documentNotice);
export function showNotice(message: string, undoId?: string): void {
  notice = { id: ++sequence, message, ...(undoId ? { undoId } : {}) };
  emit();
}
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = (): Notice | null => notice;
export function DocumentNotifications({
  mobile = false,
}: {
  mobile?: boolean;
} = {}): React.JSX.Element | null {
  const tokens = useUiTokens();
  const current = useSyncExternalStore(subscribe, read, read);
  const [busy, setBusy] = useState(false);
  if (current === null) return null;
  const close = (): void => {
    if (notice?.id === current.id) {
      notice = null;
      emit();
    }
  };
  const undoId = current.undoId;
  return (
    <Snackbar
      key={current.id}
      open
      // One duration for every notice; hovering pauses it, and an Undo in
      // flight holds it until the outcome is known.
      autoHideDuration={busy ? null : UNDO_NOTICE_MS}
      onClose={(_, reason) => {
        if (reason !== "clickaway" && !busy) close();
      }}
      anchorOrigin={{
        vertical: "bottom",
        horizontal: mobile ? "center" : "right",
      }}
      // Mobile lifts above floating thumb chrome; Desktop sits cleanly above
      // the bottom status bar on the trailing edge, clear of the sidebar,
      // Prompt footer, and centered PaneControlDock.
      sx={
        mobile
          ? { bottom: MOBILE_NOTICE_BOTTOM }
          : {
              bottom: `${uiSize(38)} !important`,
              right: `${uiSize(12)} !important`,
            }
      }
    >
      <Alert
        severity="info"
        sx={{
          ...(mobile && { width: "100%" }),
          alignItems: "center",
          bgcolor: tokens.surface.elevated,
          color: tokens.text.primary,
          border: `1px solid ${tokens.border.strong}`,
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          boxShadow: tokens.shadow.overlay,
          py: uiSize(4),
          px: uiSize(10),
          fontSize: UI_TYPE.sm,
          "& .MuiAlert-icon": {
            color: tokens.tones.info.fg,
            py: 0,
            mr: uiSize(8),
            alignItems: "center",
          },
          "& .MuiAlert-message": { py: uiSize(2), lineHeight: 1.35 },
          "& .MuiAlert-action": {
            alignItems: "center",
            alignSelf: "center",
            pt: 0,
            pl: uiSize(8),
            mr: uiSize(-2),
            gap: uiSize(2),
          },
        }}
        onClose={busy ? undefined : close}
        action={
          undoId ? (
            <>
              <Button
                disabled={busy}
                size="small"
                sx={{
                  minWidth: 0,
                  px: uiSize(8),
                  py: uiSize(2),
                  fontSize: UI_TYPE.sm,
                  fontWeight: UI_WEIGHT.strong,
                  textTransform: "none",
                  color: tokens.accent.main,
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  "&:hover": { bgcolor: tokens.accent.softBg },
                }}
                onClick={() => {
                  setBusy(true);
                  void undoEntry(undoId)
                    .then(close)
                    .catch((e: unknown) =>
                      documentNotice(e instanceof Error ? e.message : "Could not undo"),
                    )
                    .finally(() => setBusy(false));
                }}
              >
                {busy ? "Undoing…" : "Undo"}
              </Button>
              <Tooltip title="Undo history">
                <IconButton
                  aria-label="Undo history"
                  size="small"
                  disabled={busy}
                  sx={{ color: tokens.text.secondary, "&:hover": { color: tokens.text.primary } }}
                  onClick={() => {
                    close();
                    openUndoHistory();
                  }}
                >
                  <History fontSize="small" />
                </IconButton>
              </Tooltip>
              {/* An Alert with an action drops its own close button; keep a
                  visible way to dismiss the notice before it times out. */}
              <Tooltip title="Dismiss">
                <IconButton
                  aria-label="Dismiss"
                  size="small"
                  disabled={busy}
                  sx={{ color: tokens.text.secondary, "&:hover": { color: tokens.text.primary } }}
                  onClick={close}
                >
                  <Close fontSize="small" />
                </IconButton>
              </Tooltip>
            </>
          ) : undefined
        }
      >
        {current?.message}
      </Alert>
    </Snackbar>
  );
}
