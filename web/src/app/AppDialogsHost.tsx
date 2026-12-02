import { fetchSessionInfoRaw } from "../api/sessionApi";
import { Alert, Button, Snackbar, TextField, Typography } from "@mui/material";
import type React from "react";
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  appSettingsFromEvent,
  OPEN_APP_SETTINGS_EVENT,
  type SettingsProductFocus,
} from "../appSettings";
import { StableCreateDialog } from "../appSessionChrome";
import { DeleteSessionShell } from "../DeleteSessionShell";
import { type DraftFlush } from "../documents/DraftEditor";
import { leaveDrafts } from "../documents/navigation";
import { WorkspaceDraftActions, type WorkspaceDraftAction } from "../documents/WorkspaceDraft";
import { isImeKeyEvent } from "../imeKey";
import { Kbd, useConfirmEnter } from "../Kbd";
import { MOBILE_NOTICE_BOTTOM } from "../floatingComposerGeometry";
import { useNavbarAtBottom } from "../navbarSettings";
import { ENTER_LABEL, MOD_LABEL } from "../platform";
import type { SessionMeta } from "../protocol";
import { ResourceLightbox } from "../ResourceLightbox";
import { SESSION_FOLDER_SHEET_HOST } from "../SessionFolderUi";
import { SessionOverviewRows } from "../SessionList";
import type { SessionInfoPayload } from "../sessionOverview";
import { SessionReloadDialog } from "../SessionReloadDialog";
import {
  type ProviderSettingsIntent,
  type ProviderSettingsTarget,
  SettingsShell,
  type SettingsTab,
} from "../SettingsShell";
import { Sheet } from "../Sheet";
import { useSheetKeyboardDiagnostics } from "../sheetKeyboardDiagnostics";
import { releaseMobileComposerFocus } from "../composer/mobileComposerFocus";
import type { ProviderAuthShortcut } from "../providerAuthShortcut";
import {
  deleteSession,
  type ErrorNotice,
  renameSession,
  stopAndTrashSession,
  trashItems,
} from "../store";
import { movedToTrash } from "../trashFeedback";
import { UNDO_NOTICE_MS } from "../undoHistory";
import { useSurfaceProfile } from "../surface/SurfaceProfile";
import type { Mode as ThemeMode } from "../theme";
import { useDialogInputFocus } from "../useDialogInputFocus";
import type { SettingsControllerHandle } from "./AppWorkspacePrimitives";

export const SettingsController = memo(
  forwardRef<
    SettingsControllerHandle,
    {
      mobile: boolean;
      themeMode: ThemeMode;
      onSetThemeMode: (m: ThemeMode) => void;
    }
  >(function SettingsController({ mobile, themeMode, onSetThemeMode }, ref) {
    const [open, setOpen] = useState(false);
    const [initialTab, setInitialTab] = useState<SettingsTab>("settings");
    const [initialSection, setInitialSection] = useState<SettingsProductFocus>("agent");
    const providerRequestSequence = useRef(0);
    const [initialProviderIntent, setInitialProviderIntent] = useState<
      ProviderSettingsIntent | undefined
    >(undefined);
    const openSettings = useCallback(
      (
        tab: SettingsTab,
        section: SettingsProductFocus = "agent",
        providerTarget?: ProviderSettingsTarget,
      ): void => {
        // A full-cover Mobile sheet ends the current Composer focus session.
        // This stays inside the isolated controller so the focus boundary does
        // not also schedule a render of the transcript/composer owner.
        if (mobile) releaseMobileComposerFocus();
        setInitialTab(tab);
        setInitialSection(section);
        if (providerTarget) {
          providerRequestSequence.current += 1;
          setInitialProviderIntent({
            ...providerTarget,
            requestId: providerRequestSequence.current,
          });
        } else {
          setInitialProviderIntent(undefined);
        }
        setOpen(true);
      },
      [mobile],
    );
    useEffect(() => {
      const onOpen = (event: Event): void => {
        const detail = appSettingsFromEvent(event);
        openSettings(detail.tab ?? "settings", detail.section ?? "agent");
      };
      globalThis.addEventListener(OPEN_APP_SETTINGS_EVENT, onOpen);
      return () => {
        globalThis.removeEventListener(OPEN_APP_SETTINGS_EVENT, onOpen);
      };
    }, [openSettings]);
    useImperativeHandle(ref, () => ({ open: openSettings }), [openSettings]);
    return (
      <SettingsShell
        open={open}
        onClose={(): void => setOpen(false)}
        initialTab={initialTab}
        initialSection={initialSection}
        initialProviderIntent={initialProviderIntent}
        themeMode={themeMode}
        onSetThemeMode={onSetThemeMode}
      />
    );
  }),
);

// Responsive delete-session confirmation. Same split as SettingsShell —
// Drawer anchor=bottom (iOS-style bottom sheet with drag handle) on phones
// and portrait iPad; centred Dialog on desktop and landscape iPad. Replaces
// the browser `window.confirm` which is unstyled, blocks input, and can't
// adapt its layout per viewport.
/** Report a Trash move with Undo, or why it was refused. */

export function RenameSessionShell({
  session,
  onClose,
  onConfirm,
}: {
  session: SessionMeta;
  onClose: () => void;
  onConfirm: (title: string) => void;
}): React.JSX.Element {
  const [value, setValue] = useState(session.title);
  const inputRef = useRef<HTMLInputElement>(null);
  const navbarAtBottom = useNavbarAtBottom();
  const desktop = useSurfaceProfile().kind === "desktop";
  // The opener mounts this component with flushSync after synchronously
  // closing the action menu. The hook's layout effect therefore focuses the
  // real input inside the initiating tap, which is the only reliable way to
  // raise iOS's software keyboard for a newly mounted field; on Desktop it
  // claims the field again after the dialog's focus trap has settled.
  useDialogInputFocus(inputRef, desktop);
  // The control sample for the folder name prompt (sheetKeyboardDiagnostics).
  useSheetKeyboardDiagnostics(
    "session-rename",
    !desktop,
    () => inputRef.current?.closest("[role='dialog']") ?? null,
  );
  const trimmed = value.trim();
  const canSave = trimmed.length > 0 && trimmed !== session.title;
  const submit = (): void => {
    if (canSave) onConfirm(trimmed);
  };
  useConfirmEnter(desktop, submit, { suppressBareEnter: false });
  return (
    <Sheet
      forceSheet={navbarAtBottom}
      open
      onClose={onClose}
      title="Rename session"
      mobileDismiss="none"
      actions={
        <>
          <Button onClick={onClose} color="inherit">
            Cancel
            <Kbd keys="Esc" />
          </Button>
          <Button
            onClick={submit}
            onKeyDown={(e): void => {
              if (
                desktop &&
                e.key === "Enter" &&
                !e.metaKey &&
                !e.ctrlKey &&
                !isImeKeyEvent(e.nativeEvent)
              )
                e.preventDefault();
            }}
            variant="contained"
            disabled={!canSave}
          >
            Save
            <Kbd
              keys={`${MOD_LABEL}${ENTER_LABEL}`}
              availability={canSave ? "available" : "inactive"}
            />
          </Button>
        </>
      }
    >
      <TextField
        fullWidth
        inputRef={inputRef}
        label="Title"
        value={value}
        onChange={(e): void => setValue(e.target.value)}
        onKeyDown={(e): void => {
          if (e.key === "Enter" && !e.shiftKey && !isImeKeyEvent(e.nativeEvent)) {
            e.preventDefault();
            if (!desktop) submit();
          }
        }}
        sx={{ mt: 1 }}
        helperText="Shown in the sidebar and the title bar."
      />
    </Sheet>
  );
}

export function SessionInfoShell({
  session,
  onClose,
}: {
  session: SessionMeta | null;
  onClose: () => void;
}): React.JSX.Element | null {
  const navbarAtBottom = useNavbarAtBottom();
  const [info, setInfo] = useState<SessionInfoPayload | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!session) return undefined;
    setInfo(null);
    setError(false);
    const ctrl = new AbortController();
    void fetchSessionInfoRaw(session.id, ctrl.signal)
      .then((r) =>
        r.ok ? (r.json() as Promise<SessionInfoPayload>) : Promise.reject(new Error("not found")),
      )
      .then(setInfo)
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => {
      ctrl.abort();
    };
  }, [session?.id]);
  if (!session) return null;
  let body: React.JSX.Element;
  if (error) {
    body = (
      <Typography color="error" variant="body2" sx={{ p: 1 }}>
        Couldn't load session info.
      </Typography>
    );
  } else if (!info) {
    body = (
      <Typography variant="body2" sx={{ p: 1, color: "text.secondary" }}>
        Loading…
      </Typography>
    );
  } else {
    body = <SessionOverviewRows info={info} live={session} />;
  }
  return (
    <Sheet
      forceSheet={navbarAtBottom}
      cover={navbarAtBottom}
      open
      onClose={onClose}
      title="Session info"
      islandContext={
        navbarAtBottom
          ? {
              title: session.title || "Session info",
              status: session.status,
              facts: [
                { label: "Provider", value: session.provider },
                { label: "Workspace", value: session.cwd },
              ],
            }
          : undefined
      }
    >
      {body}
    </Sheet>
  );
}

export interface AppDialogsHostProps {
  mobile: boolean;
  navbarAtBottom: boolean;
  themeMode: ThemeMode;
  onSetThemeMode: (mode: ThemeMode) => void;
  draftAction: WorkspaceDraftAction | null;
  setDraftAction: React.Dispatch<React.SetStateAction<WorkspaceDraftAction | null>>;
  draftBeforeLeave: React.MutableRefObject<DraftFlush>;
  draftRouteId: string | null;
  dialogOpen: boolean;
  setDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  newSessionFolderRef: React.MutableRefObject<string | null>;
  setPendingCreatedSession: React.Dispatch<React.SetStateAction<SessionMeta | null>>;
  setActiveId: (id: string | null) => void;
  drawerOpenRef: React.MutableRefObject<boolean>;
  onMobileDrawerOpenChange?: ((open: boolean) => void) | undefined;
  settleMobileDrawerRef: React.MutableRefObject<
    ((open: boolean, initialVelocityPxPerMs?: number) => void) | null
  >;
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  pick: (id: string) => void;
  pendingDelete: SessionMeta | null;
  setPendingDelete: React.Dispatch<React.SetStateAction<SessionMeta | null>>;
  pendingRename: SessionMeta | null;
  setPendingRename: React.Dispatch<React.SetStateAction<SessionMeta | null>>;
  pendingReload: SessionMeta | null;
  setPendingReload: React.Dispatch<React.SetStateAction<SessionMeta | null>>;
  pendingInfo: SessionMeta | null;
  setPendingInfo: React.Dispatch<React.SetStateAction<SessionMeta | null>>;
  settingsControllerRef: React.RefObject<SettingsControllerHandle | null>;
  activeSession: SessionMeta | null;
  errorOpen: boolean;
  lastError: ErrorNotice | null | undefined;
  setShownErrorSeq: React.Dispatch<React.SetStateAction<number>>;
  providerAuthShortcut: ProviderAuthShortcut | null;
  openSettings: (
    tab: SettingsTab,
    section?: SettingsProductFocus,
    providerTarget?: ProviderSettingsTarget,
  ) => void;
}

function AppErrorSnackbar(props: {
  mobile: boolean;
  errorOpen: boolean;
  lastError: ErrorNotice | null | undefined;
  setShownErrorSeq: React.Dispatch<React.SetStateAction<number>>;
  providerAuthShortcut: ProviderAuthShortcut | null;
  openSettings: (
    tab: SettingsTab,
    section?: SettingsProductFocus,
    providerTarget?: ProviderSettingsTarget,
  ) => void;
}): React.JSX.Element | null {
  const { mobile, errorOpen, lastError, setShownErrorSeq, providerAuthShortcut, openSettings } =
    props;
  if (!errorOpen) return null;
  return (
    <Snackbar
      open
      // One duration for every notice (hover pauses it).
      autoHideDuration={UNDO_NOTICE_MS}
      onClose={(): void => setShownErrorSeq(lastError?.seq ?? 0)}
      anchorOrigin={{
        vertical: "bottom",
        horizontal: mobile ? "center" : "right",
      }}
      // Lift above the measured Composer stack on mobile so the toast
      // never covers the input or its action row.
      sx={{
        bottom: {
          xs: MOBILE_NOTICE_BOTTOM,
          sm: 24,
        },
      }}
    >
      <Alert
        severity={lastError?.severity ?? "error"}
        variant="filled"
        action={
          providerAuthShortcut ? (
            <Button
              color="inherit"
              size="small"
              onClick={(): void => {
                setShownErrorSeq(lastError?.seq ?? 0);
                openSettings("providers", undefined, {
                  providerId: providerAuthShortcut.providerId,
                  autoBeginAuthentication: true,
                });
              }}
            >
              {providerAuthShortcut.actionLabel}
            </Button>
          ) : undefined
        }
        onClose={(): void => setShownErrorSeq(lastError?.seq ?? 0)}
        sx={{ maxWidth: 480 }}
      >
        {providerAuthShortcut?.message ?? lastError?.message ?? ""}
      </Alert>
    </Snackbar>
  );
}

export function AppDialogsHost(props: AppDialogsHostProps): React.JSX.Element {
  const {
    mobile,
    themeMode,
    onSetThemeMode,
    draftAction,
    setDraftAction,
    draftBeforeLeave,
    draftRouteId,
    dialogOpen,
    setDialogOpen,
    newSessionFolderRef,
    setPendingCreatedSession,
    setActiveId,
    settleMobileDrawerRef,
    setDrawerOpen,
    pick,
    pendingDelete,
    setPendingDelete,
    pendingRename,
    setPendingRename,
    pendingReload,
    setPendingReload,
    pendingInfo,
    setPendingInfo,
    settingsControllerRef,
    errorOpen,
    lastError,
    setShownErrorSeq,
    providerAuthShortcut,
    openSettings,
  } = props;
  return (
    <>
      {draftAction && (
        <WorkspaceDraftActions
          key={draftAction.draft.id + draftAction.action}
          request={draftAction}
          onClose={() => setDraftAction(null)}
          beforeLeave={draftBeforeLeave}
          activeId={draftRouteId}
          onRemoved={leaveDrafts}
        />
      )}
      <StableCreateDialog
        onDraftCreated={(id) => pick(`draft:${id}`)}
        open={dialogOpen}
        initialFolder={newSessionFolderRef.current}
        onClose={(): void => {
          newSessionFolderRef.current = null;
          setDialogOpen(false);
        }}
        onCreated={(session): void => {
          // The daemon returns a durable Starting session before its
          // Machine workspace and worker are ready. Select it now so
          // preparation belongs to the destination page, not to the
          // creation sheet. Do not defer this state behind drawer
          // animation: the id already names a real persisted session.
          setPendingCreatedSession(session);
          setActiveId(session.id);
          // Creation already records placement on the Controller.
          // Do not enqueue a second move to a directory which may
          // have been removed while the workspace was preparing.
          newSessionFolderRef.current = null;
          if (mobile && settleMobileDrawerRef.current) {
            settleMobileDrawerRef.current(false, 0);
          } else {
            setDrawerOpen(false);
          }
        }}
      />
      {pendingDelete && (
        <DeleteSessionShell
          session={pendingDelete}
          onClose={(): void => setPendingDelete(null)}
          onStopAndTrash={(): void => {
            if (pendingDelete)
              movedToTrash(
                pendingDelete,
                pendingDelete.status === "busy"
                  ? stopAndTrashSession(pendingDelete.id)
                  : trashItems({ sessions: [pendingDelete.id] }),
              );
            setPendingDelete(null);
          }}
          onDeletePermanently={(): void => {
            if (pendingDelete) void deleteSession(pendingDelete.id);
            setPendingDelete(null);
          }}
        />
      )}
      {/* Folder sheets opened from inside the Sessions list mount here,
                beside the session shells: outside the Mobile drawer layer and
                inside the keyboard-resized app box (see SessionFolderUi). */}
      <div {...{ [SESSION_FOLDER_SHEET_HOST]: "" }} />
      {pendingRename && (
        <RenameSessionShell
          session={pendingRename}
          onClose={(): void => setPendingRename(null)}
          onConfirm={(title): void => {
            if (pendingRename) {
              // Optimistic rename via the title-sync engine: the new
              // title shows instantly and converges on every terminal.
              renameSession(pendingRename.id, title);
            }
            setPendingRename(null);
          }}
        />
      )}
      <SessionInfoShell session={pendingInfo} onClose={(): void => setPendingInfo(null)} />
      {pendingReload && (
        <SessionReloadDialog session={pendingReload} onClose={(): void => setPendingReload(null)} />
      )}
      <ResourceLightbox />
      <SettingsController
        ref={settingsControllerRef}
        mobile={mobile}
        themeMode={themeMode}
        onSetThemeMode={onSetThemeMode}
      />
      <AppErrorSnackbar
        mobile={mobile}
        errorOpen={errorOpen}
        lastError={lastError}
        setShownErrorSeq={setShownErrorSeq}
        providerAuthShortcut={providerAuthShortcut}
        openSettings={openSettings}
      />
    </>
  );
}
