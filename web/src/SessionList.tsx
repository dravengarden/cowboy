import { List, Stack, type Theme, Typography } from "@mui/material";
import type React from "react";
import { useMemo, useRef } from "react";
import { desktopScrollbarSx } from "./desktop/desktopScrollbar";
import type { DraftMetadata } from "./documents/model";
import type { WorkspaceDraftAction } from "./documents/WorkspaceDraft";
import { MobileSessionsDock } from "./MobileSessionsDock";
import type { SessionMeta } from "./protocol";
import { useSessionFoldControl } from "./SessionFoldControl";
import { SessionsSyncedCaption } from "./SessionOfflineBadges";
import { InfoRow, SessionOverviewRows } from "./SessionOverviewRows";
import { SessionTrashSection } from "./SessionTrash";
import { desktopSize } from "./surface/desktopSize";
import { TriggerSessionsSection } from "./TriggerSessions";
import {
  CreateDialog,
  NO_SESSIONS,
  type WorkspaceChoice,
  type WorkspaceWorkItem,
} from "./sessions/CreateSessionDialog";
import {
  DesktopSessionInfoPanel,
  FolderActivityBadges,
  LoadingState,
  MovePickLabel,
  type MovePickSubject,
  ScheduleBadge,
  ScheduleBadgeIcon,
  SessionProjectionBadge,
  SessionsSpotlight,
} from "./sessions/SessionListChrome";
import { SessionListOverlays } from "./sessions/SessionListOverlays";
import { renderSessionTreeRow } from "./sessions/SessionListRows";
import {
  buildSessionListRowStyles,
  CURRENT_ROW_FILL,
  SessionRowMemo,
} from "./sessions/sessionListRowStyles";
import {
  DesktopSessionShortcut,
  DesktopSidebarAction,
  desktopPaneCollapseModule,
  loadDesktopPaneCollapse,
  DesktopSessionRowKeyLegend,
  SessionListTopBar,
} from "./sessions/SessionListTopBar";
import {
  executeFoldersAction,
  executeSessionRowCommand,
  handleDesktopSessionListKeyDown,
  SESSION_ROW_EVENTS,
  SESSION_ROW_KEY_COMMANDS,
  type SessionRowCommand,
  SETTLE_RELEASE_EVENTS,
  useSessionListDesktopEffects,
} from "./sessions/useSessionListCommands";
import { useSessionListOrdering } from "./sessions/useSessionListOrdering";
import { NO_COLLAPSED_FOLDERS, useSessionListState } from "./sessions/useSessionListState";

export {
  CreateDialog,
  CURRENT_ROW_FILL,
  DesktopSessionInfoPanel,
  DesktopSessionShortcut,
  DesktopSidebarAction,
  desktopPaneCollapseModule,
  FolderActivityBadges,
  InfoRow,
  LoadingState,
  loadDesktopPaneCollapse,
  MovePickLabel,
  type MovePickSubject,
  NO_COLLAPSED_FOLDERS,
  NO_SESSIONS,
  ScheduleBadge,
  ScheduleBadgeIcon,
  SESSION_ROW_EVENTS,
  SESSION_ROW_KEY_COMMANDS,
  SessionOverviewRows,
  SessionProjectionBadge,
  type SessionRowCommand,
  SessionRowMemo,
  SessionsSpotlight,
  SETTLE_RELEASE_EVENTS,
  type WorkspaceChoice,
  type WorkspaceWorkItem,
};

function buildSessionListSx({
  desktop,
  mobileDrawer,
  pinned,
  movePicking,
  movePick,
}: {
  desktop: boolean;
  mobileDrawer: boolean;
  pinned: boolean;
  movePicking: boolean;
  movePick: MovePickSubject | null;
}): Record<string, unknown> {
  return {
    ...(movePicking && movePick
      ? {
          "& [data-move-pick-dim='true']": { opacity: 0.4 },
          [`& [data-desktop-item="${CSS.escape(movePick.key)}"]`]: {
            outline: (theme: Theme) => `2px dashed ${theme.palette.primary.main}`,
            outlineOffset: -2,
          },
        }
      : {}),
    flex: 1,
    overflowY: "auto",
    pt: mobileDrawer ? "calc(var(--cowboy-system-top-clearance, 0px) + 20px)" : undefined,
    scrollPaddingTop: mobileDrawer
      ? "calc(var(--cowboy-system-top-clearance, 0px) + 20px)"
      : undefined,
    overflowX: "hidden",
    ...(desktop ? desktopScrollbarSx : {}),
    pb: desktop
      ? undefined
      : mobileDrawer
        ? "calc(84px + env(safe-area-inset-bottom, 0px))"
        : "calc(76px + env(safe-area-inset-bottom, 0px))",
    "& .cowboy-session-grip": { mx: "-10px" },
    "& .cowboy-session-grip-slot": { width: 24 },
    "& .cowboy-session-actions": { ml: 0 },
    "& .cowboy-folder-chevron": { width: 28, mx: 0 },
    "@media (pointer: fine) and (hover: hover)": {
      py: 0.5,
      "& .cowboy-session-grip, & .cowboy-session-actions": {
        width: desktopSize(24),
        minWidth: 0,
        height: desktopSize(32),
        minHeight: 0,
        borderRadius: "6px",
      },
      "& .cowboy-session-grip": { mx: desktopSize(-4) },
      "& .cowboy-session-grip-slot": { width: desktopSize(16), height: desktopSize(32) },
      "& .cowboy-session-actions": { ml: 0.25, mr: 0 },
      "& .cowboy-folder-chevron": { width: 24, mx: 0 },
      "& .cowboy-session-grip .MuiSvgIcon-root, & .cowboy-session-actions .MuiSvgIcon-root": {
        fontSize: "1.125rem",
      },
    },
    ...(desktop && {
      // Composite sections retain layout containment; individual rows also isolate paint.
      "& > *": { contain: "layout" },
      "& > [data-desktop-item]": { contain: "layout style paint" },
      // Prevent animated spinners from overlap-promoting every sibling row to an IOSurface.
      "&:not([data-dragging='true']):not([data-drag-pending='true']) > [data-desktop-item]": {
        contentVisibility: "auto",
        containIntrinsicSize: "auto 52px",
      },
      "&[data-scrolling='true'] *": {
        transitionDuration: "0s !important",
        transitionDelay: "0s !important",
      },
      "& .cowboy-session-grip:not(.cowboy-folder-chevron)": {
        opacity: pinned ? 1 : 0,
        transition: "opacity 120ms ease",
        "&:hover": { bgcolor: "transparent", color: "text.secondary" },
      },
      "& [data-desktop-item]:hover .cowboy-session-grip:not(.cowboy-folder-chevron)": {
        opacity: 1,
        transitionDelay: "250ms",
      },
      "& [data-desktop-item]:focus .cowboy-session-grip:not(.cowboy-folder-chevron), & .cowboy-session-grip:not(.cowboy-folder-chevron):focus-visible":
        {
          opacity: 1,
          transitionDelay: "0ms",
        },
      "& .cowboy-session-actions:not(.Mui-disabled):not([data-menu-open='true'])": {
        opacity: 0,
        transition: "opacity 120ms ease",
        "&:hover": { bgcolor: "transparent", color: "text.primary" },
      },
      "& [data-desktop-item]:hover .cowboy-session-actions": {
        opacity: 1,
        transitionDelay: "250ms",
      },
      "& [data-desktop-item]:focus .cowboy-session-actions, & .cowboy-session-actions:focus-visible":
        {
          opacity: 1,
          transitionDelay: "0ms",
        },
      "& .cowboy-folder-trailing": {
        position: "relative",
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        minWidth: `calc(2 * ${desktopSize(24)} + 6px)`,
        ml: 0.5,
      },
      "& .cowboy-folder-trailing [data-folder-activity]": {
        mr: desktopSize(6),
        transition: "opacity 120ms ease",
      },
      "& .cowboy-folder-trailing .cowboy-row-actions": {
        position: "absolute",
        top: 0,
        bottom: 0,
        right: 0,
        display: "flex",
        alignItems: "center",
        gap: "2px",
        opacity: 0,
        pointerEvents: "none",
        transition: "opacity 120ms ease",
        "& .cowboy-session-actions": { ml: 0 },
      },
      "& [data-desktop-item]:hover .cowboy-folder-trailing .cowboy-row-actions": {
        opacity: 1,
        pointerEvents: "auto",
        transitionDelay: "250ms",
      },
      "& [data-desktop-item]:hover .cowboy-folder-trailing [data-folder-activity]": {
        opacity: 0,
        transitionDelay: "250ms",
      },
      "& [data-desktop-item]:focus .cowboy-folder-trailing .cowboy-row-actions, & .cowboy-folder-trailing .cowboy-row-actions:focus-within, & .cowboy-folder-trailing[data-menu-open='true'] .cowboy-row-actions":
        {
          opacity: 1,
          pointerEvents: "auto",
          transitionDelay: "0ms",
        },
      "& [data-desktop-item]:focus .cowboy-folder-trailing [data-folder-activity], & .cowboy-folder-trailing:focus-within [data-folder-activity], & .cowboy-folder-trailing[data-menu-open='true'] [data-folder-activity]":
        {
          opacity: 0,
          transitionDelay: "0ms",
        },
    }),
  };
}

function buildSessionListRowsContext(params: {
  desktop: boolean;
  mobileDrawer: boolean;
  allowNewSession: boolean;
  sessions: SessionMeta[];
  activeId: string | null;
  state: ReturnType<typeof useSessionListState>;
  ordering: ReturnType<typeof useSessionListOrdering>;
  fold: ReturnType<typeof useSessionFoldControl>;
  styles: ReturnType<typeof buildSessionListRowStyles>;
  rowLive: React.MutableRefObject<{
    onPick: (id: string) => void;
    onDraftCopy: (document: string, session: SessionMeta) => void;
    onRequestInfo: (s: SessionMeta) => void;
    activeId: string | null;
  }>;
  hoverPrefetchTimer: React.MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  onPick: (id: string) => void;
  onDraftAction: (action: WorkspaceDraftAction) => void;
  onNewInFolder?: ((folder: string | null) => void) | undefined;
}) {
  const { state, ordering } = params;
  return {
    desktop: params.desktop,
    mobileDrawer: params.mobileDrawer,
    allowNewSession: params.allowNewSession,
    sessions: params.sessions,
    sessionFolders: state.sessionFolders,
    activeId: params.activeId,
    deletingSessionIds: state.deletingSessionIds,
    handedOff: state.handedOff,
    accounts: state.accounts,
    pinned: state.pinned,
    setPinned: state.setPinned,
    movePicking: state.movePicking,
    movePrefix: state.movePrefix,
    moveLabelOf: state.moveLabelOf,
    performMove: state.performMove,
    sessionLabelsShown: state.sessionLabelsShown,
    jumpLabels: state.jumpLabels,
    sortable: ordering.sortable,
    copyTarget: ordering.copyTarget,
    dropFolderName: ordering.dropFolderName,
    dropHighlight: ordering.dropHighlight,
    fold: params.fold,
    styles: params.styles,
    menuAnchor: state.menuAnchor,
    setMenuAnchor: state.setMenuAnchor,
    folderMenu: state.folderMenu,
    setFolderMenu: state.setFolderMenu,
    setFolderCollapsed: state.setFolderCollapsed,
    revealMovedRow: state.revealMovedRow,
    rowLive: params.rowLive,
    hoverPrefetchTimer: params.hoverPrefetchTimer,
    scrollingRef: state.scrollingRef,
    onPick: params.onPick,
    onDraftAction: params.onDraftAction,
    onNewInFolder: params.onNewInFolder,
    childrenByParent: state.tree.childrenByParent,
    childSummaries: state.tree.childSummaries,
    expandedParentIds: state.expandedParentIds,
    toggleChildExpanded: state.toggleChildExpanded,
    toggleChildShowAll: state.toggleChildShowAll,
    detachChildSession: state.detachChildSession,
  };
}

export function SessionList({
  sessions,
  drafts,
  activeId,
  onDraftAction,
  onDraftCopy,
  onPick,
  onNew,
  onNewInFolder,
  onClose,
  onOpenSettings,
  onOpenAbout,
  onRequestDelete,
  onRequestInfo,
  onRequestReload,
  onRequestRename,
  loaded,
  desktop,
  mobileDrawer = false,
  mobileDrawerOpen = false,
  phone = false,
  allowNewSession = true,
  desktopHeaderActions = null,
}: {
  sessions: SessionMeta[];
  drafts: readonly DraftMetadata[];
  onDraftAction: (action: WorkspaceDraftAction) => void;
  onDraftCopy: (document: string, session: SessionMeta) => void;
  activeId: string | null;
  onPick: (id: string) => void;
  onNew: () => void;
  /** "New session here" from a folder: the created session is filed there. */
  onNewInFolder?: ((folder: string | null) => void) | undefined;
  onClose?: (() => void) | undefined;
  onOpenSettings?: (() => void) | undefined;
  onOpenAbout?: (() => void) | undefined;
  onRequestDelete: (s: SessionMeta) => void;
  onRequestInfo: (s: SessionMeta) => void;
  onRequestReload: (s: SessionMeta) => void;
  onRequestRename: (s: SessionMeta) => void;
  loaded: boolean;
  desktop: boolean;
  mobileDrawer?: boolean;
  mobileDrawerOpen?: boolean;
  phone?: boolean;
  allowNewSession?: boolean;
  desktopHeaderActions?: HTMLElement | null;
}): React.JSX.Element {
  const listRef = useRef<HTMLUListElement>(null);
  const hoverPrefetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rowLive = useRef({ onPick, onDraftCopy, onRequestInfo, activeId });
  rowLive.current = { onPick, onDraftCopy, onRequestInfo, activeId };

  const state = useSessionListState({
    sessions,
    drafts,
    activeId,
    desktop,
    onRequestRename,
    listRef,
  });

  const fold = useSessionFoldControl({
    listRef,
    tree: state.tree,
    folders: state.sessionFolders,
    collapsed: state.collapsed,
    setCollapsed: (next) => state.setCollapsed(() => next),
    activeId,
    bottomInset: mobileDrawer ? 84 : 0,
    onLocate: state.setMovedRow,
  });

  const ordering = useSessionListOrdering({
    tree: state.tree,
    rowKeys: state.rowKeys,
    rowByKey: state.rowByKey,
    sessionFolders: state.sessionFolders,
    mobileDrawer,
    listRef,
    revealMovedRow: state.revealMovedRow,
    onDraftCopy,
  });

  const commandCtx = {
    desktop,
    activeId,
    drafts,
    byId: state.byId,
    sessionFolders: state.sessionFolders,
    collapsed: state.collapsed,
    expandedParentIds: state.expandedParentIds,
    tree: state.tree,
    trashTree: state.trashTree,
    handedOff: state.handedOff,
    listRef,
    fold,
    toggleChildExpanded: state.toggleChildExpanded,
    toggleChildShowAll: state.toggleChildShowAll,
    toggleTrash: state.toggleTrash,
    setTrashMenu: state.setTrashMenu,
    setTrashRow: state.setTrashRow,
    setPinned: state.setPinned,
    setFolderCollapsed: state.setFolderCollapsed,
    setFolderMenu: state.setFolderMenu,
    setMenuAnchor: state.setMenuAnchor,
    setMovePicker: state.setMovePicker,
    setNamePrompt: state.setNamePrompt,
    setDeleteFolder: state.setDeleteFolder,
    setDefaultsFolder: state.setDefaultsFolder,
    focusRow: state.focusRow,
    focusPrompt: state.focusPrompt,
    revealSession: state.revealSession,
    startMovePick: state.startMovePick,
    onPick,
    onNew,
    onNewInFolder,
    onDraftAction,
    onRequestRename,
    onRequestDelete,
  };

  const runRowCommand = (
    command: SessionRowCommand,
    rowKey: string,
    el: HTMLElement,
    detail: { toggle?: boolean } = {},
  ): void => executeSessionRowCommand(commandCtx, command, rowKey, el, detail);
  const runRowCommandRef = useRef(runRowCommand);
  runRowCommandRef.current = runRowCommand;

  const selectSessionLabel = (label: string): boolean => {
    const session = state.displayedSessions.find(
      (candidate) => state.jumpLabels.get(candidate) === label,
    );
    if (!session || session.id === activeId) return false;
    state.revealSession(session.id);
    state.setPinned(false);
    onPick(session.id);
    state.focusRow(session.id);
    return true;
  };
  const selectSessionLabelRef = useRef(selectSessionLabel);
  selectSessionLabelRef.current = selectSessionLabel;

  const runFoldersAction = (action: string, rowKey: string | null): void =>
    executeFoldersAction(commandCtx, action, rowKey);
  const runFoldersActionRef = useRef(runFoldersAction);
  runFoldersActionRef.current = runFoldersAction;

  useSessionListDesktopEffects({
    desktop,
    mobileDrawer,
    mobileDrawerOpen,
    loaded,
    activeId,
    tree: state.tree,
    movedRow: state.movedRow,
    setMovedRow: state.setMovedRow,
    foldersHydrated: state.sessionFolders.folders.length > 0,
    pinned: state.pinned,
    setPinned: state.setPinned,
    sortableOrder: ordering.sortable.order,
    menuAnchorRowId: state.menuAnchor?.row.id,
    listRef,
    revealSession: state.revealSession,
    revealMovedRow: state.revealMovedRow,
    applyRowOrderRef: ordering.applyRowOrderRef,
    runRowCommandRef,
    runFoldersActionRef,
    selectSessionLabelRef,
    onMovePickKeyRef: state.onMovePickKeyRef,
  });

  const styles = useMemo(
    () => buildSessionListRowStyles(desktop, mobileDrawer),
    [desktop, mobileDrawer],
  );
  const rowsCtx = buildSessionListRowsContext({
    desktop,
    mobileDrawer,
    allowNewSession,
    sessions,
    activeId,
    state,
    ordering,
    fold,
    styles,
    rowLive,
    hoverPrefetchTimer,
    onPick,
    onDraftAction,
    onNewInFolder,
  });

  const listSx = useMemo(
    () =>
      buildSessionListSx({
        desktop,
        mobileDrawer,
        pinned: state.pinned,
        movePicking: state.movePicking,
        movePick: state.movePick,
      }),
    [desktop, mobileDrawer, state.pinned, state.movePicking, state.movePick],
  );
  return (
    <Stack
      sx={{
        height:
          desktop || mobileDrawer ? "100%" : "calc(100% + 76px + env(safe-area-inset-bottom, 0px))",
        mb: desktop || mobileDrawer ? 0 : "calc(-76px - env(safe-area-inset-bottom, 0px))",
        position: mobileDrawer ? "relative" : undefined,
        minHeight: 0,
      }}
    >
      <SessionListTopBar
        desktop={desktop}
        mobileDrawer={mobileDrawer}
        allowNewSession={allowNewSession}
        desktopHeaderActions={desktopHeaderActions}
        sessions={sessions}
        listRef={listRef}
        copyTarget={ordering.copyTarget}
        movePicking={state.movePicking}
        movePick={state.movePick}
        movePrefix={state.movePrefix}
        moveLabelOf={state.moveLabelOf}
        performMove={state.performMove}
        pinned={state.pinned}
        fold={fold}
        runFoldersAction={runFoldersAction}
        onNew={onNew}
        onPick={onPick}
      />
      <List
        dense
        ref={listRef}
        data-dragging={ordering.sortable.drag ? "true" : undefined}
        data-desktop-fold-action={desktop ? (fold.action ?? undefined) : undefined}
        data-mobile-overflow-layer={mobileDrawer ? "true" : undefined}
        onKeyDownCapture={(event): void =>
          handleDesktopSessionListKeyDown({
            event,
            desktop,
            pinned: state.pinned,
            setPinned: state.setPinned,
            listRef,
            runRowCommand,
          })
        }
        data-move-picking={state.movePicking ? "true" : undefined}
        sx={listSx}
      >
        {mobileDrawer && <SessionsSyncedCaption />}
        {ordering.sortable.order.map((rowKey) => {
          const row = state.rowByKey.get(rowKey);
          return row ? renderSessionTreeRow(row, rowKey, rowsCtx) : null;
        })}
        {loaded && !state.movePicking && (
          <>
            <TriggerSessionsSection
              sessions={state.displayedSessions}
              accounts={state.accounts}
              activeId={activeId}
              onPick={onPick}
              onRequestDelete={onRequestDelete}
              onRequestInfo={onRequestInfo}
              rowSx={styles.trashRowSx}
              now={state.trashNow}
            />
            <SessionTrashSection
              tree={state.trashTree}
              expanded={state.trashExpanded}
              onToggle={(key): void => state.toggleTrash(key)}
              retentionDays={state.trashRetention.days}
              now={state.trashNow}
              desktop={desktop}
              rowSx={styles.trashRowSx}
              onOpenRow={state.setTrashRow}
              onOpenMenu={(): void => state.setTrashMenu(true)}
            />
          </>
        )}
        {sessions.length === 0 &&
          (loaded ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: "center" }}>
              No sessions yet.
            </Typography>
          ) : (
            <LoadingState compact />
          ))}
      </List>
      {desktop && <DesktopSessionRowKeyLegend />}
      {mobileDrawer && (
        <MobileSessionsDock
          phone={phone}
          fold={fold}
          onNew={allowNewSession ? onNew : undefined}
          onClose={onClose}
          onOpenAbout={onOpenAbout}
          onOpenSettings={onOpenSettings}
        />
      )}
      <SessionListOverlays
        desktop={desktop}
        allowNewSession={allowNewSession}
        sessions={sessions}
        byId={state.byId}
        treeDrafts={state.treeDrafts}
        sessionFolders={state.sessionFolders}
        folderOf={state.tree.folderOf}
        parentOf={state.tree.parentOf}
        detachChildSession={state.detachChildSession}
        menuAnchor={state.menuAnchor}
        setMenuAnchor={state.setMenuAnchor}
        menuHandedOff={state.menuHandedOff}
        menuSessionMuted={state.menuSessionMuted}
        toggleMenuSessionNotifications={state.toggleMenuSessionNotifications}
        menuHibernate={state.menuHibernate}
        hibernateMenuSession={state.hibernateMenuSession}
        menuProjection={state.menuProjection}
        setMenuProjection={state.setMenuProjection}
        requestRenameFromMenu={state.requestRenameFromMenu}
        folderMenu={state.folderMenu}
        setFolderMenu={state.setFolderMenu}
        folderMenuFolder={state.folderMenuFolder}
        folderMenuCount={state.folderMenuCount}
        unboundProjects={state.unboundProjects}
        projectLabels={state.projectLabels}
        namePrompt={state.namePrompt}
        setNamePrompt={state.setNamePrompt}
        openFolderName={state.openFolderName}
        movePicker={state.movePicker}
        setMovePicker={state.setMovePicker}
        defaultsFolder={state.defaultsFolder}
        setDefaultsFolder={state.setDefaultsFolder}
        selectFolderSessions={state.selectFolderSessions}
        setSelectFolderSessions={state.setSelectFolderSessions}
        projectPicker={state.projectPicker}
        setProjectPicker={state.setProjectPicker}
        deleteFolder={state.deleteFolder}
        setDeleteFolder={state.setDeleteFolder}
        deleteFolderPlan={state.deleteFolderPlan}
        trashRow={state.trashRow}
        setTrashRow={state.setTrashRow}
        trashMenu={state.trashMenu}
        setTrashMenu={state.setTrashMenu}
        trashTree={state.trashTree}
        trashRetention={state.trashRetention}
        setFolderCollapsed={state.setFolderCollapsed}
        focusRow={state.focusRow}
        revealSession={state.revealSession}
        moveItem={state.moveItem}
        onPick={onPick}
        onNewInFolder={onNewInFolder}
        onRequestDelete={onRequestDelete}
        onRequestInfo={onRequestInfo}
        onRequestReload={onRequestReload}
      />
    </Stack>
  );
}
