import { cssTint, shadeVar } from "../ui/themes/variables";
import { UI_TYPE, uiSize } from "../ui/tokens/designTokens";
import { SessionRowMemo, type SessionListRowStyles } from "./sessionListRowStyles";
import { ChevronRight, ExpandMore, ExpandMoreOutlined, MoreVert } from "@mui/icons-material";
import { Box, IconButton, ListItemText, type SxProps, type Theme, Typography } from "@mui/material";
import type React from "react";
import { useRef } from "react";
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
import { DesktopSessionRowActions } from "./DesktopSidebarRowChrome";
import { useDesktopRowChrome } from "./useDesktopRowChrome";
import type { SessionRowCommand } from "./useSessionListCommands";
import { DelayedNetworkProgress } from "../NetworkActionFeedback";

type RowChrome = ReturnType<typeof useDesktopRowChrome>;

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

function SessionListFolderRow({
  row,
  rowKey,
  ctx,
}: {
  row: Extract<SessionTreeRow, { kind: "folder" }>;
  rowKey: string;
  ctx: SessionListRowsContext;
}): React.JSX.Element {
  const f = row.folder;
  const { styles, sortable, desktop } = ctx;
  return (
    <SessionRowMemo
      deps={[
        f,
        row.depth,
        row.expanded,
        row.sessionCount,
        row.activity.working,
        row.activity.attention,
        row.activity.live,
        desktop,
        styles,
        ctx.pinned,
        ctx.movePicking,
        ctx.movePrefix,
        ctx.moveLabelOf(f.id),
        ctx.movePicking ? ctx.performMove : null,
        ctx.dropHighlight(row, rowKey),
        sortable.drag,
        ctx.folderMenu?.folder.id === f.id,
        ctx.allowNewSession,
        ctx.onNewInFolder,
        ctx.sessions,
        ctx.sessionFolders,
        ctx.onPick,
      ]}
      render={() =>
        desktop ? (
          <DesktopFolderRowContent row={row} rowKey={rowKey} ctx={ctx} />
        ) : (
          <FolderRowContent row={row} rowKey={rowKey} ctx={ctx} />
        )
      }
    />
  );
}

type FolderContentProps = {
  row: Extract<SessionTreeRow, { kind: "folder" }>;
  rowKey: string;
  ctx: SessionListRowsContext;
  chrome?: RowChrome | undefined;
};

function DesktopFolderRowContent(props: FolderContentProps) {
  const chrome = useDesktopRowChrome();
  return <FolderRowContent {...props} chrome={chrome} />;
}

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

export function DesktopFolderActionsWithHint(
  props: React.ComponentProps<typeof DesktopSidebarFolderActions>,
) {
  const root = useRef<HTMLDivElement>(null);
  const { canCreate, movePicking, menuOpen, revealed } = props;
  const shown = !movePicking && (revealed || menuOpen);
  return (
    <HintTooltip
      title="Actions"
      density="card"
      widget={<FolderActionsTooltip canCreate={canCreate} />}
      suppressed={!shown}
      placement="left"
      slotProps={{
        popper: {
          anchorEl: () =>
            root.current?.querySelector<HTMLElement>("[data-desktop-row-actions]") ??
            root.current ??
            document.documentElement,
        },
      }}
    >
      <Box
        ref={root}
        sx={{ display: "contents" }}
        onMouseOver={(event) => {
          // The shared row chrome already renders its real action buttons.
          // Like MUI's own anchor handling, remove their native title
          // synchronously; the rich group hint replaces it, with no wrapper
          // box, changed hit target, or duplicated action geometry.
          const button = (event.target as Element).closest?.("[data-ui-chrome-action]");
          if (button && shown) button.removeAttribute("title");
        }}
      >
        <DesktopSidebarFolderActions {...props} />
      </Box>
    </HintTooltip>
  );
}

function FolderRowContent({ row, rowKey, ctx, chrome }: FolderContentProps): React.JSX.Element {
  const f = row.folder;
  const { styles, sortable, desktop } = ctx;
  return (
    <ReliableListItemButton
      disableRipple={desktop}
      key={rowKey}
      data-haptic="selection"
      data-desktop-item={rowKey}
      data-desktop-folder-row="true"
      {...chrome?.handlers}
      data-move-pick-dim={
        ctx.movePicking && ctx.moveLabelOf(f.id) === undefined ? "true" : undefined
      }
      onPointerDown={
        ctx.movePicking && ctx.moveLabelOf(f.id) !== undefined
          ? (event): void => {
              event.preventDefault();
              ctx.performMove(f.id);
            }
          : undefined
      }
      data-desktop-pin-active={desktop && ctx.pinned ? "true" : undefined}
      data-drop-target={ctx.dropHighlight(row, rowKey) === "header" ? "true" : undefined}
      aria-expanded={row.expanded}
      ref={sortable.registerItem(rowKey)}
      style={sortable.itemStyle(rowKey)}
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
          .then(() => ctx.revealMovedRow(`draft:${id}`, f.id))
          .catch((error: Error) => documentNotice(error.message));
      }}
      onActivate={(): void => ctx.setFolderCollapsed([f.id], row.expanded)}
      sx={{
        ...styles.flushRowSx,
        ...styles.treeGuideSx(row.depth),
        ...styles.dropHighlightSx(ctx.dropHighlight(row, rowKey)),
        ...styles.rowIndentSx(row.depth),
        pr: styles.ROW_END_PR,
        ...(desktop && {
          height: uiSize(30),
          minHeight: uiSize(30),
          mt: row.depth === 0 ? uiSize(4) : 0,
          py: 0,
          pr: uiSize(6),
          gap: uiSize(4),
          containerType: "inline-size",
          containerName: "sidebar-folder",
          fontSize: UI_TYPE.base,
        }),
        "@media (pointer: fine) and (hover: hover)": {
          ...(styles.rowIndentSx(row.depth)["@media (pointer: fine) and (hover: hover)"] as Record<
            string,
            unknown
          >),
          pr: desktop ? uiSize(6) : 0,
          py: desktop ? 0 : 0.25,
        },
      }}
    >
      {ctx.movePicking && ctx.moveLabelOf(f.id) !== undefined && (
        <MovePickLabel label={ctx.moveLabelOf(f.id)!} typed={ctx.movePrefix} />
      )}
      <FolderRowIdentity row={row} ctx={ctx} />
      {desktop ? (
        <DesktopFolderActionsWithHint
          row={row}
          revealed={chrome?.revealed ?? false}
          focused={chrome?.focused ?? false}
          canCreate={ctx.allowNewSession && Boolean(ctx.onNewInFolder)}
          movePicking={ctx.movePicking || ctx.pinned}
          menuOpen={ctx.folderMenu?.folder.id === f.id}
          onNew={() => ctx.onNewInFolder?.(f.id)}
          onMenu={(el) => ctx.setFolderMenu({ folder: f, el })}
        />
      ) : (
        <SessionFolderRowTrailing row={row} ctx={ctx} />
      )}
    </ReliableListItemButton>
  );
}

function FolderRowIdentity({ row, ctx }: Pick<FolderContentProps, "row" | "ctx">) {
  const { desktop } = ctx;
  const title = (
    <SessionFolderTitle
      row={row}
      desktop={desktop}
      sessions={ctx.sessions}
      folders={ctx.sessionFolders}
      onPick={ctx.onPick}
    />
  );
  return (
    <>
      <Box
        className="cowboy-session-grip cowboy-folder-chevron"
        aria-hidden
        sx={{
          width: desktop ? uiSize(13.5) : desktopSize(44),
          height: desktop ? uiSize(13.5) : desktopSize(44),
          flexShrink: 0,
          display: "grid",
          placeItems: "center",
          color: "text.secondary",
        }}
      >
        {desktop ? (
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
  chrome,
  jumpLabel,
}: {
  session: SessionMeta;
  ctx: SessionListRowsContext;
  deleting: boolean;
  foldedChildren: readonly SessionMeta[] | undefined;
  childSummary: SessionChildSummary | undefined;
  childrenExpanded: boolean;
  chrome?: RowChrome | undefined;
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
    const showActions =
      !ctx.pinned &&
      !ctx.movePicking &&
      !jumpLabel &&
      (chrome?.revealed || ctx.menuAnchor?.row.id === session.id);
    return (
      <DesktopSessionRowTitle
        session={session}
        active={active}
        grip={grip}
        accounts={ctx.accounts}
        foldedChildren={foldedChildren}
        handedOff={ctx.handedOff.has(session.id)}
        actions={
          deleting ? (
            <DelayedNetworkProgress size={uiSize(14)} />
          ) : showActions ? (
            <DesktopSessionRowActions
              session={session}
              focused={chrome?.focused ?? false}
              menuOpen={ctx.menuAnchor?.row.id === session.id}
              runCommand={(command, el) =>
                ctx.rowLive.current.runRowCommand(command, session.id, el)
              }
            />
          ) : null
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

function SessionListSessionRow({
  row,
  ctx,
}: {
  row: Extract<SessionTreeRow, { kind: "session" }>;
  ctx: SessionListRowsContext;
}): React.JSX.Element {
  const s = row.session;
  const { desktop, activeId, sortable, pinned } = ctx;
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
    <SessionRowMemo
      key={s.id}
      deps={[
        s,
        s.id === activeId,
        ctx.handedOff.has(s.id),
        deleting,
        jumpLabel,
        desktop,
        pinned,
        row.depth,
        sortable.drag,
        ctx.dropFolderName,
        ctx.dropHighlight(row, s.id),
        pulse === undefined ? null : (pulse as { animation?: string }).animation,
        ctx.accounts,
        ctx.mobileDrawer,
        childSummary?.tasks ?? 0,
        childSummary?.forks ?? 0,
        childSummary?.active ?? 0,
        childSummary?.attention ?? 0,
        childrenExpanded,
        childAttentionSig,
        desktop && ctx.movePicking,
        desktop && ctx.menuAnchor?.row.id === s.id,
      ]}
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
        return desktop ? <DesktopSessionRowContent {...props} /> : <SessionRowContent {...props} />;
      }}
    />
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
  chrome?: RowChrome | undefined;
};

function DesktopSessionRowContent(props: SessionContentProps) {
  const chrome = useDesktopRowChrome();
  return <SessionRowContent {...props} chrome={chrome} />;
}

function SessionRowContent({
  row,
  ctx,
  deleting,
  jumpLabel,
  pulse,
  childSummary,
  foldedChildren,
  childrenExpanded,
  chrome,
}: SessionContentProps) {
  const s = row.session;
  const { desktop, activeId, sortable, pinned } = ctx;
  return (
    <ReliableListItemButton
      disableRipple={desktop}
      key={s.id}
      data-haptic="selection"
      data-desktop-item={s.id}
      data-desktop-session-row={desktop ? "true" : undefined}
      data-session-has-children={desktop && foldedChildren?.length ? "true" : undefined}
      {...chrome?.handlers}
      data-desktop-current={desktop && s.id === activeId ? "true" : undefined}
      data-desktop-pin-active={desktop && pinned ? "true" : undefined}
      data-session-deleting={deleting ? "true" : undefined}
      aria-busy={deleting || undefined}
      aria-disabled={deleting || undefined}
      ref={sortable.registerItem(s.id)}
      style={sortable.itemStyle(s.id)}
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
              }, 150);
            }
          : undefined
      }
      onPointerLeave={
        desktop ? (): void => clearTimeout(ctx.hoverPrefetchTimer.current) : undefined
      }
      onActivate={(): void => {
        if (deleting) return;
        ctx.setPinned(false);
        ctx.rowLive.current.onPick(s.id);
      }}
      sx={buildSessionRowSx({ row, s, ctx, deleting, pulse })}
    >
      <SessionRowIdentity
        session={s}
        ctx={ctx}
        deleting={deleting}
        foldedChildren={foldedChildren}
        childSummary={childSummary}
        childrenExpanded={childrenExpanded}
        chrome={chrome}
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
        onPick={() => ctx.onPick(`draft:${row.draft.id}`)}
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
