import type React from "react";
import { useMemo, useRef } from "react";
import type { WorkspaceDraftAction } from "../../documents/WorkspaceDraft";
import type { SessionMeta } from "../../protocol";
import { useSessionFoldControl } from "../../SessionFoldControl";
import { buildSessionListRowStyles } from "../../sessions/sessionListRowStyles";
import {
  executeFoldersAction,
  executeSessionRowCommand,
  type SessionRowCommand,
  useSessionListDesktopEffects,
} from "../../sessions/useSessionListCommands";
import { useSessionListOrdering } from "../../sessions/useSessionListOrdering";
import { useSessionListState } from "../../sessions/useSessionListState";
import { useNavigatorMove } from "./useNavigatorMove";
import type { DesktopNavigatorProps } from "./DesktopNavigator";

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

export function useNavigatorState({
  sessions,
  drafts,
  activeId,
  onDraftAction,
  onDraftCopy,
  onPick,
  onNew,
  onNewInFolder,
  onRequestDelete,
  onRequestInfo,
  onRequestRename,
  loaded,
  desktop = true,
  mobileDrawer = false,
  mobileDrawerOpen = false,
  allowNewSession = true,
}: DesktopNavigatorProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const hoverPrefetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rowLive = useRef({ onPick, onDraftCopy, onRequestInfo, activeId });
  rowLive.current = { onPick, onDraftCopy, onRequestInfo, activeId };

  const baseState = useSessionListState({
    sessions,
    drafts,
    activeId,
    desktop,
    onRequestRename,
    listRef,
  });

  const move = useNavigatorMove(baseState);
  const state = move.state;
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

  const { runRowCommand, runFoldersAction } = useNavigatorCommands({
    desktop,
    activeId,
    drafts,
    state,
    listRef,
    fold,
    onPick,
    onNew,
    onNewInFolder,
    onDraftAction,
    onRequestRename,
    onRequestDelete,
    mobileDrawer,
    mobileDrawerOpen,
    loaded,
    ordering,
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

  return { state, listRef, fold, ordering, styles, rowsCtx, runRowCommand, runFoldersAction, move };
}

function useNavigatorCommands({
  desktop,
  activeId,
  drafts,
  state,
  listRef,
  fold,
  onPick,
  onNew,
  onNewInFolder,
  onDraftAction,
  onRequestRename,
  onRequestDelete,
  mobileDrawer,
  mobileDrawerOpen,
  loaded,
  ordering,
}: Pick<
  DesktopNavigatorProps,
  | "activeId"
  | "drafts"
  | "onPick"
  | "onNew"
  | "onNewInFolder"
  | "onDraftAction"
  | "onRequestRename"
  | "onRequestDelete"
  | "loaded"
> & {
  desktop: boolean;
  mobileDrawer: boolean;
  mobileDrawerOpen: boolean;
  state: ReturnType<typeof useSessionListState>;
  listRef: React.RefObject<HTMLUListElement | null>;
  fold: ReturnType<typeof useSessionFoldControl>;
  ordering: ReturnType<typeof useSessionListOrdering>;
}) {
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

  return { runRowCommand, runFoldersAction };
}
