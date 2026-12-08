import { Close, History, Undo } from "@mui/icons-material";
import { Alert, Button, IconButton, Snackbar, Tooltip } from "@mui/material";
import { useState, useSyncExternalStore } from "react";
import { UNDO_NOTICE_MS } from "../undoHistory";
import { MOBILE_NOTICE_BOTTOM } from "../floatingComposerGeometry";
import { undoEntry } from "../undoActions";
import { openUndoHistory } from "../UndoHistorySheet";
import { registerNotificationSink } from "../services/context";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize, useUiTokens } from "../ui";
import { ToastStack, ToastSurface, type ToastVariant } from "../ui/toast";
import { desktopLeaderLabel, DESKTOP_WORKSPACE_KEYS } from "../desktop/commands/workspaceShortcuts";

interface Notice {
  id: number;
  message: string;
  variant: ToastVariant;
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
export function documentNotice(message: string, variant: ToastVariant = "info"): void {
  showNotice(message, undefined, variant);
}
registerNotificationSink(documentNotice);
export function showNotice(
  message: string,
  undoId?: string,
  variant: ToastVariant = undoId ? "success" : "info",
): void {
  notice = { id: ++sequence, message, variant, ...(undoId ? { undoId } : {}) };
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
  const undo = undoId
    ? () => {
        setBusy(true);
        void undoEntry(undoId)
          .then(close)
          .catch((e: unknown) =>
            documentNotice(e instanceof Error ? e.message : "Could not undo", "error"),
          )
          .finally(() => setBusy(false));
      }
    : undefined;
  const history = () => {
    close();
    openUndoHistory();
  };
  if (!mobile) {
    return (
      <ToastStack>
        <ToastSurface
          key={current.id}
          variant={current.variant}
          title={current.message}
          role="alert"
          durationMs={UNDO_NOTICE_MS}
          persistent={busy}
          onDismiss={busy ? undefined : close}
          actions={
            undo
              ? [
                  {
                    id: "undo",
                    label: busy ? "Undoing…" : "Undo",
                    kind: "primary",
                    icon: <Undo />,
                    pending: busy,
                    onClick: undo,
                  },
                  {
                    label: "Undo history",
                    icon: <History />,
                    shortcut: desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.undoHistory),
                    disabled: busy,
                    onClick: history,
                  },
                ]
              : undefined
          }
        />
      </ToastStack>
    );
  }
  return (
    <MobileDocumentNotice
      current={current}
      busy={busy}
      undo={undo}
      history={history}
      close={close}
    />
  );
}

function MobileDocumentNotice({
  current,
  busy,
  undo,
  history,
  close,
}: {
  current: Notice;
  busy: boolean;
  undo: (() => void) | undefined;
  history: () => void;
  close: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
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
        horizontal: "center",
      }}
      // Mobile lifts above the measured Composer and floating thumb chrome.
      sx={{ bottom: MOBILE_NOTICE_BOTTOM }}
    >
      <Alert
        severity="info"
        sx={{
          width: "100%",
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
                onClick={undo}
              >
                {busy ? "Undoing…" : "Undo"}
              </Button>
              <Tooltip title="Undo history">
                <IconButton
                  aria-label="Undo history"
                  size="small"
                  disabled={busy}
                  sx={{ color: tokens.text.secondary, "&:hover": { color: tokens.text.primary } }}
                  onClick={history}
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
