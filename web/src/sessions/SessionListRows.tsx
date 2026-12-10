import { SidebarPinnedDocRow } from "./SidebarPinnedDocRow";
import { MOVE_CHEVRON_WIDTH, MovePickCurrentCaption } from "./SessionMovePickRows";
import { uiHoverRow } from "../ui/primitives/hoverStyles";
import { useUiTokens } from "../ui/primitives/useUiTokens";
import { cssTint, shadeVar, tokenVar } from "../ui/themes/variables";
import { uiSize } from "../ui/tokens/designTokens";
import {
  SessionRowMemo,
  sidebarSortableStyle,
  sidebarSortableMemoKey,
  type SessionListRowStyles,
} from "./sessionListRowStyles";
import { ChevronRight, ExpandMore, ExpandMoreOutlined, MoreVert } from "@mui/icons-material";
import { Box, IconButton, ListItemText, type SxProps, type Theme, Typography } from "@mui/material";
import React, { useMemo, useRef } from "react";
import { SidebarActionsSuppressed } from "./DesktopSidebarRowChrome";
import { documentNotice } from "../documents/DocumentNotifications";
import { DRAFT_DRAG_TYPE } from "../documents/model";
import { draftRepository } from "../documents/store";
import { type WorkspaceDraftAction, WorkspaceDraftRow } from "../documents/WorkspaceDraft";
import { HintTooltip } from "../HintTooltip";
import { ShortcutGroupWidget } from "../ui/tooltip";
import type { SessionMeta } from "../protocol";
import { ReliableListItemButton } from "../ReliableListItemButton";
import type { useSessionFoldControl } from "../SessionFoldControl";
import type { SessionFolder, SessionFoldersValue } from "../sessionFolders";
import {
  DesktopSessionRowTitle,
  FolderAttentionContext,
  FolderIdentityTooltip,
  SessionFolderTitle,
  SessionRowGrip,
  SessionRowTitle,
} from "../SessionRowTitle";
import type { SessionTreeRow } from "../sessionTree";
import { prefetchSessionRowTail } from "./sessionListActions";
import type { SubscriptionSnapshot } from "../subscriptionAccounts";
import { desktopSize } from "../surface/desktopSize";
import type { useSortable } from "../useSortable";
import { FolderActivityBadges, MovePickLabel } from "./SessionListChrome";
import {
  type SessionChildSummary,
  SessionChildFoldBadge,
  SessionListChildOverflowRow,
  SessionListChildRow,
  SessionRowTrailingControls,
} from "./SessionListChildRows";

import { SessionRowSecondaryMeta } from "./SessionListBadges";
import { DesktopSidebarFolderActions } from "./DesktopSidebarFolderActions";
import type { SessionRowCommand } from "./useSessionListCommands";
import { DelayedNetworkProgress } from "../NetworkActionFeedback";

export interface SessionListRowsContext {
  desktop: boolean;
  mobileDrawer: boolean;
  allowNewSession: boolean;
  sessions: SessionMeta[];
  sessionFolders: SessionFoldersValue;
  activeId: string | null;
  deletingSessionIds: ReadonlySet<string>;
  handedOff: ReadonlySet<string>;
  accounts: SubscriptionSnapshot | undefined;
  pinned: boolean;
  setPinned: (pinned: boolean) => void;
  movePicking: boolean;
  movePrefix: string;
  moveCurrentFolder?: string | null | undefined;
  moveLabelOf: (folder: string | null) => string | undefined;
  performMove: (folder: string | null) => void;
  sessionLabelsShown: boolean;
  jumpLabels: ReadonlyMap<SessionMeta, string>;
  sortable: ReturnType<typeof useSortable>;
  dropFolderName: string | null;
  dropHighlight: (row: SessionTreeRow, key: string) => "header" | "body" | null;
  fold: ReturnType<typeof useSessionFoldControl>;
  styles: SessionListRowStyles;
  menuAnchor: { row: SessionMeta; el: HTMLElement } | null;
  setMenuAnchor: (next: { row: SessionMeta; el: HTMLElement } | null) => void;
  folderMenu: { folder: SessionFolder; el: HTMLElement } | null;
  setFolderMenu: (next: { folder: SessionFolder; el: HTMLElement } | null) => void;
  setFolderCollapsed: (ids: readonly string[], value: boolean) => void;
  revealMovedRow: (key: string, folder: string | null) => void;
  rowLive: React.MutableRefObject<{
    onPick: (id: string) => void;
    onRequestInfo: (s: SessionMeta) => void;
    activeId: string | null;
    runRowCommand: (command: SessionRowCommand, rowKey: string, el: HTMLElement) => void;
  }>;
  scrollingRef: React.MutableRefObject<boolean>;
  hoverPrefetchTimer: React.MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  onPick: (id: string) => void;
  onDraftAction: (action: WorkspaceDraftAction) => void;
  onNewInFolder?: ((folder: string | null) => void) | undefined;
  childrenByParent: ReadonlyMap<string, readonly SessionMeta[]>;
  childSummaries: ReadonlyMap<string, SessionChildSummary>;
  expandedParentIds: ReadonlySet<string>;
  toggleChildExpanded: (parentId: string) => void;
  toggleChildShowAll: (parentId: string) => void;
  detachChildSession: (sessionId: string) => void;
}

function SessionFolderRowTrailing({
  row,
  ctx,
}: {
  row: Extract<SessionTreeRow, { kind: "folder" }>;
  ctx: SessionListRowsContext;
}): React.JSX.Element {
  const f = row.folder;
  const { desktop } = ctx;
  return (
    <Box
      data-menu-open={ctx.folderMenu?.folder.id === f.id ? "true" : undefined}
      className="cowboy-folder-trailing"
      sx={desktop ? undefined : { display: "contents" }}
    >
      <FolderActivityBadges activity={row.activity} total={row.sessionCount} />
      <Box className="cowboy-row-actions" sx={desktop ? undefined : { display: "contents" }}>
        <HintTooltip title="" placement="left" enterDelay={600} enterNextDelay={600}>
          <IconButton
            disableRipple={desktop}
            className="cowboy-session-actions"
            aria-label={`folder actions ${f.name}`}
            data-menu-open={ctx.folderMenu?.folder.id === f.id ? "true" : undefined}
            onClick={(e): void => {
              e.stopPropagation();
              ctx.setFolderMenu({ folder: f, el: e.currentTarget });
            }}
            sx={{
              ml: 0.5,
              width: desktopSize(44),
              height: desktopSize(44),
              flexShrink: 0,
              position: "relative",
            }}
          >
            <MoreVert sx={{ fontSize: "1.5rem" }} />
          </IconButton>
        </HintTooltip>
      </Box>
    </Box>
  );
}

export function folderRowDependencies(
  row: Extract<SessionTreeRow, { kind: "folder" }>,
  rowKey: string,
  ctx: SessionListRowsContext,
): readonly unknown[] {
  const f = row.folder;
  const { styles, sortable, desktop } = ctx;
  return [
    f,
    row.depth,
    row.expanded,
    row.sessionCount,
    row.activity.working,
    row.activity.attention,
    row.activity.live,
    desktop,
    styles,
    ctx.movePicking,
    ctx.movePrefix,
    ctx.moveLabelOf(f.id),
    ctx.moveCurrentFolder === f.id,
    ctx.dropHighlight(row, rowKey),
    sidebarSortableMemoKey(sortable, rowKey, desktop),
    ctx.folderMenu?.folder.id === f.id,
    ctx.allowNewSession,
    Boolean(ctx.onNewInFolder),
  ];
}

function SessionListFolderRow({
  row,
  rowKey,
  ctx,
}: {
  row: Extract<SessionTreeRow, { kind: "folder" }>;
  rowKey: string;
  ctx: SessionListRowsContext;
}): React.JSX.Element {
  const { sortable } = ctx;
  const live = useRef(ctx);
  live.current = ctx;
  const attention = useMemo(
    () => ({
      sessions: ctx.sessions,
      folders: ctx.sessionFolders,
      onPick: (id: string) => live.current.onPick(id),
    }),
    [ctx.sessions, ctx.sessionFolders],
  );
  return (
    <SidebarActionsSuppressed.Provider
      value={ctx.pinned || ctx.movePicking || Boolean(sortable.drag)}
    >
      <FolderAttentionContext.Provider value={attention}>
        <SessionRowMemo
          deps={folderRowDependencies(row, rowKey, ctx)}
          render={() => <FolderRowContent row={row} rowKey={rowKey} ctx={ctx} live={live} />}
        />
      </FolderAttentionContext.Provider>
    </SidebarActionsSuppressed.Provider>
  );
}

type FolderContentProps = {
  row: Extract<SessionTreeRow, { kind: "folder" }>;
  rowKey: string;
  ctx: SessionListRowsContext;
  live: React.RefObject<SessionListRowsContext>;
};

export function FolderActionsTooltip({ canCreate }: { canCreate: boolean }) {
  return (
    <ShortcutGroupWidget
      title="Folder actions"
      actions={[
        { label: "Actions", keys: "S" },
        { label: "Move to", keys: "M" },
        { label: "Rename", keys: "R / I" },
        { label: "New folder", keys: "N" },
        ...(canCreate ? [{ label: "New session", keys: "A" }] : []),
        { label: "Folder defaults", keys: "," },
        { label: "Move to Trash", keys: "X" },
      ]}
      scope="Focused folder · Sessions"
    />
  );
}

export function DesktopFolderActionsWithHint({
  folders,
  getFolders,
  ...props
}: React.ComponentProps<typeof DesktopSidebarFolderActions> & {
  folders?: SessionFoldersValue | undefined;
  getFolders?: (() => SessionFoldersValue) | undefined;
}) {
  const { row, canCreate } = props;
  return (
    <DesktopSidebarFolderActions
      {...props}
      tooltipContent={() => (
        <>
          <FolderIdentityTooltip row={row} folders={getFolders?.() ?? folders} copyPaths />
          <Box sx={{ borderTop: `1px solid ${tokenVar("border.subtle")}` }}>
            <FolderActionsTooltip canCreate={canCreate} />
          </Box>
        </>
      )}
    />
  );
}

function FolderRowContent({ row, rowKey, ctx, live }: FolderContentProps): React.JSX.Element {
  const f = row.folder;
  const { styles, sortable, desktop } = ctx;
  const tokens = useUiTokens();
  const destination = ctx.movePicking && ctx.moveLabelOf(f.id) !== undefined;
  return (
    <ReliableListItemButton
      disableRipple={desktop}
      key={rowKey}
      data-haptic="selection"
      data-desktop-item={rowKey}
      data-desktop-folder-row="true"
      data-desktop-pin-active={desktop && ctx.pinned ? "true" : undefined}
      data-session-list-main-row={desktop ? "true" : undefined}
      data-row-depth={row.depth}
      data-drop-highlight={ctx.dropHighlight(row, rowKey) ?? undefined}
      data-move-pick-dim={
        ctx.movePicking && ctx.moveLabelOf(f.id) === undefined ? "true" : undefined
      }
      aria-disabled={ctx.movePicking && !destination ? true : undefined}
      data-drop-target={ctx.dropHighlight(row, rowKey) === "header" ? "true" : undefined}
      aria-expanded={row.expanded}
      ref={sortable.registerItem(rowKey)}
      style={
        desktop
          ? ({
              ...sidebarSortableStyle(sortable, rowKey, desktop),
              "--sidebar-row-indent": styles.rowIndentSx(row.depth).ml,
            } as React.CSSProperties)
          : sortable.itemStyle(rowKey)
      }
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(DRAFT_DRAG_TYPE)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }
      }}
      onDrop={(event) => {
        const id = event.dataTransfer.getData(DRAFT_DRAG_TYPE);
        if (!id) return;
        event.preventDefault();
        event.stopPropagation();
        void draftRepository()
          .document(id)
          .hydrate()
          .then(() => draftRepository().document(id).change({ type: "move", parent_id: f.id }))
          .then(() => live.current.revealMovedRow(`draft:${id}`, f.id))
          .catch((error: Error) => documentNotice(error.message));
      }}
      onActivate={(): void => {
        if (!ctx.movePicking) live.current.setFolderCollapsed([f.id], row.expanded);
        else if (destination) live.current.performMove(f.id);
      }}
      sx={
        desktop
          ? destination
            ? uiHoverRow(tokens, false)
            : undefined
          : {
              ...styles.flushRowSx,
              ...styles.treeGuideSx(row.depth),
              ...styles.dropHighlightSx(ctx.dropHighlight(row, rowKey)),
              ...styles.rowIndentSx(row.depth),
              pr: styles.ROW_END_PR,
              "@media (pointer: fine) and (hover: hover)": {
                ...(styles.rowIndentSx(row.depth)[
                  "@media (pointer: fine) and (hover: hover)"
                ] as Record<string, unknown>),
                pr: 0,
                py: 0.25,
              },
            }
      }
    >
      <FolderRowIdentity row={row} ctx={ctx} live={live} />
      {desktop ? (
        <DesktopFolderActionsWithHint
          row={row}
          folders={ctx.sessionFolders}
          canCreate={ctx.allowNewSession && Boolean(ctx.onNewInFolder)}
          movePicking={ctx.movePicking}
          getFolders={() => live.current.sessionFolders}
          onNew={() => live.current.onNewInFolder?.(f.id)}
          onMenu={(el) => ctx.setFolderMenu({ folder: f, el })}
          runCommand={(command, el) => ctx.rowLive.current.runRowCommand(command, rowKey, el)}
        />
      ) : (
        <SessionFolderRowTrailing row={row} ctx={ctx} />
      )}
      {ctx.movePicking && ctx.moveCurrentFolder === f.id && <MovePickCurrentCaption />}
    </ReliableListItemButton>
  );
}

function FolderRowIdentity({ row, ctx, live }: Pick<FolderContentProps, "row" | "ctx" | "live">) {
  const { desktop } = ctx;
  const title = (
    <SessionFolderTitle
      row={row}
      desktop={desktop}
      movePicking={ctx.movePicking}
      sessions={ctx.sessions}
      folders={ctx.sessionFolders}
      onPick={(id) => ctx.rowLive.current.onPick(id)}
      getFolders={() => live.current.sessionFolders}
    />
  );
  return (
    <>
      <Box
        className="cowboy-session-grip cowboy-folder-chevron"
        aria-hidden={!ctx.movePicking}
        sx={{
          width: desktop ? MOVE_CHEVRON_WIDTH : desktopSize(44),
          height: desktop ? uiSize(13.5) : desktopSize(44),
          flexShrink: 0,
          display: "grid",
          placeItems: "center",
          color: "text.secondary",
        }}
      >
        {ctx.movePicking ? (
          ctx.moveLabelOf(row.folder.id) && (
            <MovePickLabel label={ctx.moveLabelOf(row.folder.id)!} typed={ctx.movePrefix} />
          )
        ) : desktop ? (
          <ExpandMoreOutlined
            sx={{ fontSize: uiSize(13.5), transform: row.expanded ? undefined : "rotate(-90deg)" }}
          />
        ) : row.expanded ? (
          <ExpandMore sx={{ fontSize: "1.5rem" }} />
        ) : (
          <ChevronRight sx={{ fontSize: "1.5rem" }} />
        )}
      </Box>
      {desktop ? (
        title
      ) : (
        <ListItemText primary={title} slotProps={{ primary: { component: "div" } }} />
      )}
    </>
  );
}

function buildSessionRowSx({
  row,
  s,
  ctx,
  deleting,
  pulse,
}: {
  row: Extract<SessionTreeRow, { kind: "session" }>;
  s: SessionMeta;
  ctx: SessionListRowsContext;
  deleting: boolean;
  pulse: SxProps<Theme> | undefined;
}): Record<string, unknown> {
  const { desktop, sortable, styles } = ctx;
  return {
    ...styles.flushRowSx,
    ...styles.treeGuideSx(row.depth),
    ...styles.dropHighlightSx(ctx.dropHighlight(row, s.id)),
    ...styles.rowIndentSx(row.depth),
    pr: styles.ROW_END_PR,
    ...(desktop && {
      minHeight: uiSize(30),
      py: uiSize(4),
      pr: uiSize(6),
    }),
    "@media (pointer: fine) and (hover: hover)": {
      ...(styles.rowIndentSx(row.depth)["@media (pointer: fine) and (hover: hover)"] as Record<
        string,
        unknown
      >),
      pr: desktop ? uiSize(6) : 0,
      py: desktop ? uiSize(4) : 0.25,
    },
    ...(deleting && { pointerEvents: "none", opacity: 0.55 }),
    ...(pulse as Record<string, unknown> | undefined),
    ...(sortable.drag?.id === s.id && {
      bgcolor: "background.paper",
      boxShadow: (t: Theme) =>
        `0 8px 24px ${cssTint(shadeVar(t.palette.mode), t.palette.mode === "dark" ? 0.5 : 0.18)}`,
      "&::before": { display: "none" },
    }),
  };
}

function SessionRowIdentity({
  session,
  ctx,
  deleting,
  foldedChildren,
  childSummary,
  childrenExpanded,
  jumpLabel,
}: {
  session: SessionMeta;
  ctx: SessionListRowsContext;
  deleting: boolean;
  foldedChildren: readonly SessionMeta[] | undefined;
  childSummary: SessionChildSummary | undefined;
  childrenExpanded: boolean;
  jumpLabel: string | undefined;
}) {
  const active = session.id === ctx.activeId;
  const grip = (
    <SessionRowGrip
      desktop={ctx.desktop}
      deleting={deleting}
      sessionId={session.id}
      sortable={ctx.sortable}
    />
  );
  if (ctx.desktop) {
    const showActions = !jumpLabel && !deleting;
    return (
      <DesktopSessionRowTitle
        session={session}
        active={active}
        grip={grip}
        accounts={ctx.accounts}
        foldedChildren={foldedChildren}
        childSummary={childSummary}
        handedOff={ctx.handedOff.has(session.id)}
        actions={deleting ? <DelayedNetworkProgress size={uiSize(14)} /> : null}
        runCommand={
          showActions
            ? (command, el) => ctx.rowLive.current.runRowCommand(command, session.id, el)
            : undefined
        }
        foldControl={
          childSummary && (
            <SessionChildFoldBadge
              parentId={session.id}
              summary={childSummary}
              expanded={childrenExpanded}
              desktop
              onToggle={ctx.toggleChildExpanded}
            />
          )
        }
      />
    );
  }
  const meta = (
    <SessionRowSecondaryMeta
      session={session}
      accounts={ctx.accounts}
      handedOff={ctx.handedOff}
      foldedChildren={foldedChildren}
      onRequestInfo={() => ctx.rowLive.current.onRequestInfo(session)}
    />
  );
  return (
    <>
      {grip}
      <ListItemText
        sx={{ my: 0.25, minWidth: 0 }}
        primary={<SessionRowTitle session={session} active={active} />}
        secondary={meta}
        slotProps={{
          primary: { component: "div" },
          secondary: { component: "div", noWrap: true, variant: "caption" },
        }}
      />
    </>
  );
}

export function sessionDragDependencies(
  ctx: Pick<SessionListRowsContext, "sortable" | "desktop" | "dropFolderName">,
  id: string,
): readonly unknown[] {
  const dragging = ctx.sortable.draggingId === id;
  return [
    dragging,
    dragging ? ctx.dropFolderName : null,
    sidebarSortableMemoKey(ctx.sortable, id, ctx.desktop),
  ];
}

export function sessionRowDependencies(
  row: Extract<SessionTreeRow, { kind: "session" }>,
  ctx: SessionListRowsContext,
  facts: Pick<
    SessionContentProps,
    "deleting" | "jumpLabel" | "pulse" | "childSummary" | "childrenExpanded"
  > & { childAttentionSig: string },
): readonly unknown[] {
  const { deleting, jumpLabel, pulse, childSummary, childrenExpanded, childAttentionSig } = facts;
  const s = row.session;
  const { activeId, desktop } = ctx;
  return [
    s,
    s.id === activeId,
    ctx.handedOff.has(s.id),
    deleting,
    jumpLabel,
    desktop,
    row.depth,
    ...sessionDragDependencies(ctx, s.id),
    ctx.dropHighlight(row, s.id),
    pulse === undefined ? null : (pulse as { animation?: string }).animation,
    ctx.accounts,
    ctx.mobileDrawer,
    ctx.movePicking,
    childSummary?.tasks ?? 0,
    childSummary?.forks ?? 0,
    childSummary?.active ?? 0,
    childSummary?.attention ?? 0,
    childrenExpanded,
    childAttentionSig,
    ctx.menuAnchor?.row.id === s.id,
  ];
}

function SessionListSessionRow({
  row,
  ctx,
}: {
  row: Extract<SessionTreeRow, { kind: "session" }>;
  ctx: SessionListRowsContext;
}): React.JSX.Element {
  const s = row.session;
  const { activeId, sortable } = ctx;
  const deleting = ctx.deletingSessionIds.has(s.id) || s.closing === true;
  const jumpLabel = ctx.sessionLabelsShown ? ctx.jumpLabels.get(s) : undefined;
  const pulse = ctx.fold.pulseSx(s.id);
  const childSummary = ctx.childSummaries.get(s.id);
  const foldedChildren = ctx.childrenByParent.get(s.id);
  const childrenExpanded =
    childSummary !== undefined &&
    (ctx.expandedParentIds.has(s.id) ||
      (activeId !== null && (foldedChildren?.some((child) => child.id === activeId) ?? false)));
  const childAttentionSig = foldedChildren
    ? foldedChildren
        .map(
          (c) =>
            `${c.id}:${c.attention?.approvals ?? 0}:${c.attention?.questions ?? 0}:${c.attention?.other ?? 0}`,
        )
        .join(",")
    : "";
  return (
    <SidebarActionsSuppressed.Provider
      value={ctx.pinned || ctx.movePicking || Boolean(sortable.drag)}
    >
      <SessionRowMemo
        key={s.id}
        deps={sessionRowDependencies(row, ctx, {
          deleting,
          jumpLabel,
          pulse,
          childSummary,
          childrenExpanded,
          childAttentionSig,
        })}
        render={() => {
          const props = {
            row,
            ctx,
            deleting,
            jumpLabel,
            pulse,
            childSummary,
            foldedChildren,
            childrenExpanded,
          };
          return <SessionRowContent {...props} />;
        }}
      />
    </SidebarActionsSuppressed.Provider>
  );
}

type SessionContentProps = {
  row: Extract<SessionTreeRow, { kind: "session" }>;
  ctx: SessionListRowsContext;
  deleting: boolean;
  jumpLabel: string | undefined;
  pulse: SxProps<Theme> | undefined;
  childSummary: SessionChildSummary | undefined;
  foldedChildren: readonly SessionMeta[] | undefined;
  childrenExpanded: boolean;
};

function SessionRowContent({
  row,
  ctx,
  deleting,
  jumpLabel,
  pulse,
  childSummary,
  foldedChildren,
  childrenExpanded,
}: SessionContentProps) {
  const s = row.session;
  const { desktop, activeId, sortable } = ctx;
  return (
    <ReliableListItemButton
      disableRipple={desktop}
      key={s.id}
      {...(desktop && !deleting && !ctx.movePicking ? sortable.rowDragProps(s.id) : {})}
      data-haptic="selection"
      data-desktop-item={s.id}
      data-desktop-session-row={desktop ? "true" : undefined}
      data-desktop-pin-active={desktop && ctx.pinned ? "true" : undefined}
      data-session-list-main-row={desktop ? "true" : undefined}
      data-row-depth={row.depth}
      data-drop-highlight={ctx.dropHighlight(row, s.id) ?? undefined}
      data-dragging-row={sortable.drag?.id === s.id ? "true" : undefined}
      data-session-has-children={desktop && foldedChildren?.length ? "true" : undefined}
      data-desktop-current={desktop && s.id === activeId ? "true" : undefined}
      data-session-deleting={deleting ? "true" : undefined}
      aria-busy={deleting || undefined}
      aria-disabled={deleting || undefined}
      ref={sortable.registerItem(s.id)}
      style={
        desktop
          ? ({
              ...sidebarSortableStyle(sortable, s.id, desktop),
              "--sidebar-row-indent": ctx.styles.rowIndentSx(row.depth).ml,
            } as React.CSSProperties)
          : sortable.itemStyle(s.id)
      }
      selected={s.id === activeId}
      onPointerEnter={
        desktop
          ? (event): void => {
              if (
                ctx.scrollingRef.current ||
                event.pointerType !== "mouse" ||
                s.id === ctx.rowLive.current.activeId
              )
                return;
              clearTimeout(ctx.hoverPrefetchTimer.current);
              ctx.hoverPrefetchTimer.current = setTimeout(() => {
                if (!ctx.scrollingRef.current) prefetchSessionRowTail(s.id);
              }, 350);
            }
          : undefined
      }
      onPointerLeave={
        desktop ? (): void => clearTimeout(ctx.hoverPrefetchTimer.current) : undefined
      }
      onActivate={(): void => {
        if (deleting || ctx.movePicking) return;
        ctx.setPinned(false);
        ctx.rowLive.current.onPick(s.id);
      }}
      sx={desktop ? pulse : buildSessionRowSx({ row, s, ctx, deleting, pulse })}
    >
      <SessionRowIdentity
        session={s}
        ctx={ctx}
        deleting={deleting}
        foldedChildren={foldedChildren}
        childSummary={childSummary}
        childrenExpanded={childrenExpanded}
        jumpLabel={jumpLabel}
      />
      <SessionRowTrailingControls
        s={s}
        ctx={ctx}
        deleting={deleting}
        jumpLabel={jumpLabel}
        childSummary={childSummary}
        childrenExpanded={childrenExpanded}
      />
    </ReliableListItemButton>
  );
}

export function renderSessionTreeRow(
  row: SessionTreeRow,
  rowKey: string,
  ctx: SessionListRowsContext,
): React.JSX.Element | null {
  if (row.kind === "pinned_doc") return <SidebarPinnedDocRow key={rowKey} row={row} ctx={ctx} />;
  if (row.kind === "session-child") return <SessionListChildRow key={rowKey} row={row} ctx={ctx} />;
  if (row.kind === "session-child-overflow") {
    return <SessionListChildOverflowRow key={rowKey} row={row} rowKey={rowKey} ctx={ctx} />;
  }
  if (row.kind === "empty") {
    return (
      <Box
        component="li"
        key={rowKey}
        data-session-folder-empty={row.folder}
        ref={ctx.sortable.registerItem(rowKey)}
        style={ctx.sortable.itemStyle(rowKey)}
        sx={{
          ...ctx.styles.treeGuideSx(row.depth),
          ...ctx.styles.dropHighlightSx(ctx.dropHighlight(row, rowKey)),
          position: "relative",
          listStyle: "none",
          display: "flex",
          alignItems: "center",
          minHeight: ctx.desktop ? uiSize(28) : 36,
          ...ctx.styles.rowIndentSx(row.depth, 18, 12),
          pr: ctx.styles.ROW_END_PR,
          color: "text.disabled",
          "@media (pointer: fine) and (hover: hover)": {
            ...(ctx.styles.rowIndentSx(row.depth, 18, 12)[
              "@media (pointer: fine) and (hover: hover)"
            ] as Record<string, unknown>),
            minHeight: ctx.desktop ? uiSize(28) : 30,
          },
        }}
      >
        <Typography variant="caption" sx={{ fontStyle: "italic" }}>
          {ctx.sortable.drag ? "Drop here to file into this folder" : "Empty — drag a session here"}
        </Typography>
      </Box>
    );
  }
  if (row.kind === "folder") {
    return <SessionListFolderRow key={rowKey} row={row} rowKey={rowKey} ctx={ctx} />;
  }
  if (row.kind === "draft") {
    return (
      <WorkspaceDraftRow
        key={`draft:${row.draft.id}`}
        draft={row.draft}
        selected={ctx.activeId === `draft:${row.draft.id}`}
        sortable={ctx.sortable}
        desktop={ctx.desktop}
        onPick={() => {
          if (!ctx.movePicking) ctx.onPick(`draft:${row.draft.id}`);
        }}
        onAction={ctx.onDraftAction}
        sx={{
          ...ctx.styles.flushRowSx,
          ...ctx.styles.treeGuideSx(row.depth),
          ...ctx.styles.dropHighlightSx(ctx.dropHighlight(row, `draft:${row.draft.id}`)),
          ...ctx.styles.rowIndentSx(row.depth),
          pr: ctx.desktop ? uiSize(6) : 0,
        }}
      />
    );
  }
  return <SessionListSessionRow key={row.session.id} row={row} ctx={ctx} />;
}
