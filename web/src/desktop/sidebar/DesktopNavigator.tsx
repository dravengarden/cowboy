import { DesktopCreateMenu, type NavigatorCreateKind } from "./DesktopCreateMenu";
import { DesktopNavigatorTitle } from "./DesktopNavigatorTitle";
import { useNavigatorState } from "./useNavigatorState";
import { NavigatorTabGaps } from "./NavigatorTabGaps";
import type { SidebarView } from "./sidebarViews";
import { SearchOutlined } from "@mui/icons-material";
import { Box, List, Stack, type Theme, Typography } from "@mui/material";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { desktopScrollbarSx } from "../../desktop/desktopScrollbar";
import type { DraftMetadata } from "../../documents/model";
import type { WorkspaceDraftAction } from "../../documents/WorkspaceDraft";
import type { SessionMeta } from "../../protocol";
import { SessionTrashSection } from "../../SessionTrash";
import { desktopSize, glyphSize } from "../../surface/desktopSize";
import { ChromeAction, UI_ICON, UI_RADIUS, UI_TYPE, uiSize } from "../../ui";
import { tokenVar } from "../../ui/themes/variables";
import { useDesktopCommand, useDesktopCommandActions } from "../commands/DesktopCommandProvider";
import { desktopCompositionActive } from "../commands/keyIntent";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import type { useSessionFoldControl } from "../../SessionFoldControl";
import { TriggerSessionsSection } from "../../TriggerSessions";
import { LoadingState, type MovePickSubject } from "../../sessions/SessionListChrome";
import { SessionListOverlays } from "../../sessions/SessionListOverlays";
import { renderSessionTreeRow } from "../../sessions/SessionListRows";
import { DesktopSessionRowKeyLegend, SessionListTopBar } from "../../sessions/SessionListTopBar";
import { handleDesktopSessionListKeyDown } from "../../sessions/useSessionListCommands";
import { useSessionListState } from "../../sessions/useSessionListState";

function compactDesktopListSx(pinned: boolean): Record<string, unknown> {
  return {
    "& [data-desktop-item]:focus-visible": {
      outline: "none",
      bgcolor: "action.hover",
    },
    py: uiSize(2),
    "& .cowboy-session-grip, & .cowboy-session-actions": {
      width: uiSize(20),
      height: uiSize(24),
      minWidth: 0,
      minHeight: 0,
      borderRadius: `${UI_RADIUS.inset}px`,
    },
    "& .cowboy-session-grip-slot": { width: uiSize(16), height: uiSize(24) },
    "& [data-desktop-row-status]": {
      opacity: pinned ? 0 : 1,
      transition: "opacity 120ms ease",
    },
    "& [data-desktop-session-row]:hover [data-desktop-row-status]": {
      opacity: 0,
      transitionDelay: "250ms",
    },
    "& [data-desktop-session-row]:focus-within [data-desktop-row-status]": {
      opacity: 0,
      transitionDelay: "0ms",
    },
    "& .cowboy-session-grip": { mx: 0 },
    "& .cowboy-session-actions": { ml: uiSize(2), mr: 0 },
    "& [data-desktop-folder-row] .cowboy-folder-chevron": {
      width: uiSize(16),
      mr: uiSize(3),
      color: "text.secondary",
    },
    "& .cowboy-session-grip .MuiSvgIcon-root, & .cowboy-session-actions .MuiSvgIcon-root": {
      fontSize: UI_ICON.xs,
    },
    "& [data-folder-activity]": {
      px: uiSize(3),
      bgcolor: "transparent",
      height: uiSize(16),
    },
    "& [data-session-child-row], & [data-session-child-overflow]": {
      minHeight: uiSize(28),
      py: 0,
      "& .MuiTypography-root": { fontSize: UI_TYPE.sm },
    },
    "& [data-session-attention-inbox]": {
      minHeight: uiSize(18),
      height: uiSize(18),
      px: uiSize(3),
      "& .MuiButton-startIcon": { mr: uiSize(2) },
      "& .MuiSvgIcon-root": { fontSize: UI_ICON.xs },
    },
    // Prevent animated spinners from overlap-promoting every sibling row to an IOSurface.
    "& > *": { contain: "layout style paint" },
    "&:not([data-dragging='true']):not([data-drag-pending='true']) > [data-desktop-item]": {
      contentVisibility: "auto",
      containIntrinsicSize: `auto ${uiSize(32)}`,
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
    "& [data-desktop-item]:focus-within .cowboy-session-grip:not(.cowboy-folder-chevron), & .cowboy-session-grip:not(.cowboy-folder-chevron):focus-visible":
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
      minWidth: uiSize(44),
      ml: uiSize(3),
    },
    "& .cowboy-folder-trailing [data-folder-activity]": {
      mr: uiSize(3),
      transition: "opacity 120ms ease",
    },
    "& .cowboy-folder-trailing .cowboy-row-actions": {
      position: "absolute",
      top: 0,
      bottom: 0,
      right: 0,
      display: "flex",
      alignItems: "center",
      gap: uiSize(2),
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
  };
}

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
        fontSize: desktop ? UI_ICON.xs : glyphSize(18),
      },
    },
    ...(desktop && compactDesktopListSx(pinned)),
  };
}

export interface DesktopNavigatorProps {
  view?: SidebarView;
  onViewChange?: (view: SidebarView) => void;
  /** Set when the App header mounts DesktopNavigatorTitle itself. */
  hideTitle?: boolean;
  onCreate?: (kind: NavigatorCreateKind) => void;
  browserAvailable?: boolean;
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
  desktop?: boolean;
  mobileDrawer?: boolean;
  mobileDrawerOpen?: boolean;
  phone?: boolean;
  allowNewSession?: boolean;
  desktopHeaderActions?: HTMLElement | null;
}

function useNavigatorListSx(
  desktop: boolean,
  mobileDrawer: boolean,
  state: ReturnType<typeof useSessionListState>,
) {
  return useMemo(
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
}

/** Search reuses the existing indexed workspace palette (including Drafts)
 * instead of adding another search controller or a second leader router. */
function NavigatorSearchAction({ disabled }: { disabled: boolean }) {
  const { execute } = useDesktopCommandActions();
  const workspace = useDesktopWorkspace();
  const command = useMemo(
    () => ({
      id: "sessions.search",
      title: "Search workspace",
      description: "Find a Session or Draft",
      group: "Session",
      shortcut: "/",
      regions: ["sessions.list"],
      when: () => !disabled && !desktopCompositionActive(),
      run: () => execute("commandPalette.open", { anyScope: true }),
    }),
    [execute, disabled],
  );
  useDesktopCommand(command);
  return (
    <ChromeAction
      label={command.title}
      icon={<SearchOutlined />}
      shortcut="/"
      inScope={workspace.focusedRegion === "sessions.list"}
      disabled={disabled}
      onClick={() => {
        if (!desktopCompositionActive()) command.run();
      }}
    />
  );
}

function NavigatorHeader({
  props,
  view,
  onViewChange,
  fold,
  movePicking,
  pinned,
}: {
  props: DesktopNavigatorProps;
  view: SidebarView;
  onViewChange: (view: SidebarView) => void;
  fold: ReturnType<typeof useSessionFoldControl>;
  movePicking: boolean;
  pinned: boolean;
}) {
  return (
    <Box
      data-desktop-pane-header
      data-desktop-navigator-header
      sx={{
        height: uiSize(32),
        minHeight: uiSize(32),
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        gap: uiSize(4),
        px: uiSize(5),
        flexShrink: 0,
        minWidth: 0,
        borderBottom: `1px solid ${tokenVar("border.subtle")}`,
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center" }}>
        <DesktopNavigatorTitle
          view={view}
          onViewChange={onViewChange}
          fold={!movePicking && fold.action ? fold : undefined}
        />
      </Box>
      <NavigatorSearchAction disabled={movePicking || pinned} />
      {props.onCreate && props.allowNewSession !== false && !movePicking && (
        <Box sx={{ flexShrink: 0 }}>
          <DesktopCreateMenu
            onCreate={props.onCreate}
            browserAvailable={props.browserAvailable ?? false}
          />
        </Box>
      )}
    </Box>
  );
}

function LegacyNavigatorHeader({
  props,
  view,
  onViewChange,
  movePicking,
}: {
  props: DesktopNavigatorProps;
  view: SidebarView;
  onViewChange: (view: SidebarView) => void;
  movePicking: boolean;
}) {
  return (
    <Box
      sx={{
        px: 1,
        py: 0.5,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
      }}
    >
      <DesktopNavigatorTitle view={view} onViewChange={onViewChange} />
      {props.onCreate && props.allowNewSession !== false && !movePicking && (
        <DesktopCreateMenu
          onCreate={props.onCreate}
          browserAvailable={props.browserAvailable ?? false}
        />
      )}
    </Box>
  );
}

function useNavigatorView(
  props: DesktopNavigatorProps,
  listRef: ReturnType<typeof useNavigatorState>["listRef"],
) {
  const [localView, setLocalView] = useState<SidebarView>("workspace");
  const view = props.view ?? localView;
  useEffect(() => {
    if (view === "workspace") return;
    const selector =
      view === "trash" ? "[data-session-trash-root]" : "[data-session-triggers-root]";
    const row = listRef.current?.querySelector<HTMLElement>(selector);
    if (row?.getAttribute("aria-expanded") === "false") row.click();
  }, [view, props.loaded, listRef]);
  return { view, onViewChange: props.onViewChange ?? setLocalView };
}

export function DesktopNavigator(props: DesktopNavigatorProps): React.JSX.Element {
  const controller = useNavigatorState(props);
  const { state, listRef, fold, ordering, styles, rowsCtx, runRowCommand, runFoldersAction } =
    controller;
  const { view, onViewChange } = useNavigatorView(props, listRef);
  const {
    sessions,
    activeId,
    onPick,
    onNew,
    onRequestDelete,
    onRequestInfo,
    loaded,
    desktop = true,
    mobileDrawer = false,
    allowNewSession = true,
    desktopHeaderActions = null,
  } = props;
  const listSx = useNavigatorListSx(desktop, mobileDrawer, state);
  const unifiedHeader = desktop && !props.hideTitle && !desktopHeaderActions;
  return (
    <>
      {unifiedHeader && (
        <NavigatorHeader
          props={props}
          view={view}
          onViewChange={onViewChange}
          fold={fold}
          movePicking={state.movePicking}
          pinned={state.pinned}
        />
      )}
      <Stack
        sx={{
          height: unifiedHeader
            ? undefined
            : desktop || mobileDrawer
              ? "100%"
              : "calc(100% + 76px + env(safe-area-inset-bottom, 0px))",
          flex: unifiedHeader ? 1 : undefined,
          mb: desktop || mobileDrawer ? 0 : "calc(-76px - env(safe-area-inset-bottom, 0px))",
          position: unifiedHeader || mobileDrawer ? "relative" : undefined,
          minHeight: 0,
        }}
      >
        {!props.hideTitle && !unifiedHeader && (
          <LegacyNavigatorHeader
            props={props}
            view={view}
            onViewChange={onViewChange}
            movePicking={state.movePicking}
          />
        )}
        <NavigatorTabGaps move={controller.move} />
        <SessionListTopBar
          unifiedHeader={unifiedHeader}
          desktop={desktop}
          mobileDrawer={mobileDrawer}
          allowNewSession={allowNewSession && !(props.onCreate && !props.hideTitle)}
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
          {(view === "workspace" || state.movePicking) &&
            ordering.sortable.order.map((rowKey) => {
              const row = state.rowByKey.get(rowKey);
              return row ? renderSessionTreeRow(row, rowKey, rowsCtx) : null;
            })}
          {loaded && !state.movePicking && (
            <>
              {view === "automations" && (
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
              )}
              {view === "trash" && (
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
              )}
            </>
          )}
          {view === "workspace" &&
            sessions.length === 0 &&
            (loaded ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: "center" }}>
                No sessions yet.
              </Typography>
            ) : (
              <LoadingState compact />
            ))}
        </List>
        {desktop && <DesktopSessionRowKeyLegend />}
        <NavigatorOverlays props={props} state={state} />
      </Stack>
    </>
  );
}

function NavigatorOverlays({
  props,
  state,
}: {
  props: DesktopNavigatorProps;
  state: ReturnType<typeof useSessionListState>;
}): React.JSX.Element {
  const {
    desktop = true,
    allowNewSession = true,
    sessions,
    onPick,
    onNewInFolder,
    onRequestDelete,
    onRequestInfo,
    onRequestReload,
  } = props;
  return (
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
  );
}
