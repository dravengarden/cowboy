import { cssTint, tokenVar, shadeVar } from "../ui/themes/variables";
import { uiSize, UI_TYPE } from "../ui/tokens/designTokens";
import {
  CURRENT_ROW_FILL,
  SessionRowMemo,
  type SessionListRowStyles,
} from "./sessionListRowStyles";
import {
  Add,
  ChevronRight,
  DragIndicator,
  ExpandMore,
  FolderOpenOutlined,
  FolderOutlined,
  LabelOutlined,
  MoreVert,
} from "@mui/icons-material";
import {
  Box,
  Chip,
  IconButton,
  ListItemText,
  Stack,
  type SxProps,
  type Theme,
  Typography,
} from "@mui/material";
import type React from "react";
import { AccountBadge } from "../AccountBadge";
import { sessionAccountIdentity } from "../accountIdentity";
import { desktopListItemSx } from "../desktop/DesktopEmbeddedControl";
import { documentNotice } from "../documents/DocumentNotifications";
import { DRAFT_DRAG_TYPE } from "../documents/model";
import { draftRepository } from "../documents/store";
import { type WorkspaceDraftAction, WorkspaceDraftRow } from "../documents/WorkspaceDraft";
import { HintTooltip } from "../HintTooltip";
import type { SessionMeta } from "../protocol";
import { ReliableListItemButton } from "../ReliableListItemButton";
import { SessionActionBadge, SessionAttentionMenu } from "../SessionAttention";
import { SessionNextMessageBadge } from "../SessionContextCue";
import type { useSessionFoldControl } from "../SessionFoldControl";
import type { SessionFolder, SessionFoldersValue } from "../sessionFolders";
import { SessionMachineBadge } from "../SessionMachineBadge";
import { SessionObligationBadge } from "../SessionOfflineBadges";
import { sessionListProjectLabel } from "../sessionProject";
import { SessionRowTitle } from "../SessionRowTitle";
import type { SessionTreeRow } from "../sessionTree";
import { SessionUpdateBadge } from "../SessionUpdateBadge";
import { prefetchSessionRowTail } from "./sessionListActions";
import type { SubscriptionSnapshot } from "../subscriptionAccounts";
import { desktopSize } from "../surface/desktopSize";
import type { useSortable } from "../useSortable";
import {
  FolderActivityBadges,
  MovePickLabel,
  ScheduleBadge,
  SessionProjectionBadge,
} from "./SessionListChrome";
import {
  type SessionChildSummary,
  SessionListChildOverflowRow,
  SessionListChildRow,
  SessionRowTrailingControls,
} from "./SessionListChildRows";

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
  copyTarget: SessionTreeRow | undefined;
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
    onDraftCopy: (document: string, session: SessionMeta) => void;
    onRequestInfo: (s: SessionMeta) => void;
    activeId: string | null;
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
        {desktop && ctx.allowNewSession && ctx.onNewInFolder && (
          <HintTooltip
            title="New session here"
            shortcut="A"
            detail="Uses this directory's defaults"
            placement="left"
            enterDelay={600}
            enterNextDelay={600}
          >
            <IconButton
              disableRipple={desktop}
              className="cowboy-session-actions"
              aria-label={`New session in ${f.name}`}
              data-folder-new-session={f.id}
              disabled={ctx.movePicking}
              onClick={(e): void => {
                e.stopPropagation();
                ctx.onNewInFolder?.(f.id);
              }}
              sx={{
                ml: 0.5,
                width: desktopSize(44),
                height: desktopSize(44),
                flexShrink: 0,
                position: "relative",
              }}
            >
              <Add sx={{ fontSize: "1.5rem" }} />
            </IconButton>
          </HintTooltip>
        )}
        <HintTooltip
          title={desktop ? "Actions" : ""}
          detail="M move to · I rename"
          shortcut="S"
          placement="left"
          enterDelay={600}
          enterNextDelay={600}
        >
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
      render={() => <FolderRowContent row={row} rowKey={rowKey} ctx={ctx} />}
    />
  );
}

function FolderRowContent({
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
    <ReliableListItemButton
      disableRipple={desktop}
      key={rowKey}
      data-haptic="selection"
      data-desktop-item={rowKey}
      data-desktop-folder-row="true"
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
        ...(desktop && desktopListItemSx()),
        ...styles.flushRowSx,
        ...styles.treeGuideSx(row.depth),
        ...styles.dropHighlightSx(ctx.dropHighlight(row, rowKey)),
        ...styles.rowIndentSx(row.depth),
        pr: styles.ROW_END_PR,
        "@media (pointer: fine) and (hover: hover)": {
          ...(styles.rowIndentSx(row.depth)["@media (pointer: fine) and (hover: hover)"] as Record<
            string,
            unknown
          >),
          pr: 0,
          py: 0.25,
        },
      }}
    >
      {ctx.movePicking && ctx.moveLabelOf(f.id) !== undefined && (
        <MovePickLabel label={ctx.moveLabelOf(f.id)!} typed={ctx.movePrefix} />
      )}
      <Box
        className="cowboy-session-grip cowboy-folder-chevron"
        aria-hidden
        sx={{
          width: desktopSize(44),
          height: desktopSize(44),
          flexShrink: 0,
          display: "grid",
          placeItems: "center",
          color: "text.secondary",
        }}
      >
        {row.expanded ? (
          <ExpandMore sx={{ fontSize: "1.5rem" }} />
        ) : (
          <ChevronRight sx={{ fontSize: "1.5rem" }} />
        )}
      </Box>
      <ListItemText
        primary={
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
            {row.expanded ? (
              <FolderOpenOutlined
                fontSize="medium"
                sx={{ flexShrink: 0, color: "text.secondary" }}
              />
            ) : (
              <FolderOutlined fontSize="medium" sx={{ flexShrink: 0, color: "text.secondary" }} />
            )}
            <Typography variant="body2" noWrap sx={{ minWidth: 0, fontWeight: 600 }}>
              {f.name}
            </Typography>
            {f.project && (
              <Chip
                size="small"
                icon={<LabelOutlined sx={{ fontSize: `${uiSize(12.5)} !important` }} />}
                label={f.project}
                variant="outlined"
                sx={{
                  height: uiSize(19),
                  maxWidth: "8rem",
                  fontSize: UI_TYPE.xs,
                  "& .MuiChip-label": {
                    px: uiSize(6),
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  },
                }}
              />
            )}
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}
            >
              {row.sessionCount}
            </Typography>
            <SessionAttentionMenu
              sessions={ctx.sessions}
              folder={f.id}
              folders={ctx.sessionFolders}
              onPick={ctx.onPick}
            />
          </Stack>
        }
        slotProps={{ primary: { component: "div" } }}
      />
      <SessionFolderRowTrailing row={row} ctx={ctx} />
    </ReliableListItemButton>
  );
}

function SessionRowGrip({
  desktop,
  deleting,
  sessionId,
  sortable,
}: {
  desktop: boolean;
  deleting: boolean;
  sessionId: string;
  sortable: ReturnType<typeof useSortable>;
}): React.JSX.Element {
  const button = (
    <IconButton
      disableRipple={desktop}
      className="cowboy-session-grip"
      {...(deleting ? {} : sortable.handleProps(sessionId))}
      disabled={deleting}
      aria-label="Drag to reorder"
      sx={{ width: desktopSize(44), height: desktopSize(44), color: "text.disabled" }}
    >
      <DragIndicator sx={{ fontSize: "1.25rem" }} />
    </IconButton>
  );
  return (
    <Box
      className="cowboy-session-grip-slot"
      sx={{
        position: "relative",
        width: desktopSize(44),
        height: desktopSize(44),
        flexShrink: 0,
        display: "grid",
        placeItems: "center",
      }}
    >
      {desktop ? (
        <HintTooltip
          title="Drag to reorder"
          shortcut="O"
          detail="Order mode · J/K move · Esc done"
          placement="right"
          enterDelay={600}
          enterNextDelay={600}
        >
          {button}
        </HintTooltip>
      ) : (
        button
      )}
    </Box>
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
  const { desktop, activeId, sortable, styles } = ctx;
  return {
    ...(desktop && desktopListItemSx()),
    ...styles.flushRowSx,
    ...styles.treeGuideSx(row.depth),
    ...styles.dropHighlightSx(ctx.dropHighlight(row, s.id)),
    "&[data-workspace-copy-target='true']": {
      bgcolor: "action.selected",
      outline: "2px solid",
      outlineColor: "primary.main",
      outlineOffset: -2,
    },
    ...(desktop &&
      s.id === activeId && {
        "&&.Mui-selected, &&[data-desktop-current='true']": {
          bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), CURRENT_ROW_FILL),
          boxShadow: "none",
        },
        "&&.Mui-selected:hover, &&[data-desktop-current='true']:hover": {
          bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), CURRENT_ROW_FILL + 0.04),
        },
      }),
    ...styles.rowIndentSx(row.depth),
    pr: styles.ROW_END_PR,
    "@media (pointer: fine) and (hover: hover)": {
      ...(styles.rowIndentSx(row.depth)["@media (pointer: fine) and (hover: hover)"] as Record<
        string,
        unknown
      >),
      pr: 0,
      py: 0.25,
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
  const copyTargeted = ctx.copyTarget?.kind === "session" && ctx.copyTarget.session.id === s.id;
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
        copyTargeted,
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
      ]}
      render={() => (
        <ReliableListItemButton
          disableRipple={desktop}
          key={s.id}
          data-haptic="selection"
          data-desktop-item={s.id}
          data-desktop-session-row={desktop ? "true" : undefined}
          data-desktop-current={desktop && s.id === activeId ? "true" : undefined}
          data-desktop-pin-active={desktop && pinned ? "true" : undefined}
          data-workspace-copy-target={copyTargeted ? "true" : undefined}
          data-session-deleting={deleting ? "true" : undefined}
          aria-busy={deleting || undefined}
          aria-disabled={deleting || undefined}
          ref={sortable.registerItem(s.id)}
          style={sortable.itemStyle(s.id)}
          selected={s.id === activeId}
          onDragOver={(event): void => {
            if (desktop && event.dataTransfer.types.includes(DRAFT_DRAG_TYPE)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(event): void => {
            const documentId = event.dataTransfer.getData(DRAFT_DRAG_TYPE);
            if (!desktop || !documentId) return;
            event.preventDefault();
            ctx.rowLive.current.onDraftCopy(documentId, s);
          }}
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
          <SessionRowGrip
            desktop={desktop}
            deleting={deleting}
            sessionId={s.id}
            sortable={sortable}
          />
          <ListItemText
            sx={{ my: 0.25, minWidth: 0 }}
            primary={<SessionRowTitle session={s} active={s.id === activeId} />}
            secondary={
              <SessionRowSecondaryMeta
                session={s}
                accounts={ctx.accounts}
                handedOff={ctx.handedOff}
                foldedChildren={foldedChildren}
                onRequestInfo={() => ctx.rowLive.current.onRequestInfo(s)}
              />
            }
            slotProps={{
              primary: { component: "div" },
              secondary: { component: "div", noWrap: true, variant: "caption" },
            }}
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
      )}
    />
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
          minHeight: 36,
          ...ctx.styles.rowIndentSx(row.depth, 18, 12),
          pr: ctx.styles.ROW_END_PR,
          color: "text.disabled",
          "@media (pointer: fine) and (hover: hover)": {
            ...(ctx.styles.rowIndentSx(row.depth, 18, 12)[
              "@media (pointer: fine) and (hover: hover)"
            ] as Record<string, unknown>),
            minHeight: 30,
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
          ...(ctx.desktop && desktopListItemSx()),
          ...ctx.styles.flushRowSx,
          ...ctx.styles.treeGuideSx(row.depth),
          ...ctx.styles.dropHighlightSx(ctx.dropHighlight(row, `draft:${row.draft.id}`)),
          ...ctx.styles.rowIndentSx(row.depth),
          pr: 0,
        }}
      />
    );
  }
  return <SessionListSessionRow key={row.session.id} row={row} ctx={ctx} />;
}

function SessionRowSecondaryMeta({
  session,
  accounts,
  handedOff,
  foldedChildren,
  onRequestInfo,
}: {
  session: SessionMeta;
  accounts: SubscriptionSnapshot | undefined;
  handedOff: ReadonlySet<string>;
  foldedChildren?: readonly SessionMeta[] | undefined;
  onRequestInfo: () => void;
}): React.JSX.Element {
  const s = session;
  return (
    <Stack
      direction="row"
      alignItems="center"
      sx={{ minWidth: 0, maxWidth: "100%", flexWrap: "wrap", columnGap: 0.5, rowGap: 0.25 }}
    >
      <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>
        {sessionListProjectLabel(s)}
      </Typography>
      <SessionMachineBadge session={session} onInfo={onRequestInfo} compact />
      <AccountBadge account={sessionAccountIdentity(accounts, session)} />
      <SessionActionBadge session={session} foldedChildren={foldedChildren} />
      <SessionNextMessageBadge sessionId={session.id} />
      {handedOff.has(session.id) && (
        <Chip
          data-session-history
          size="small"
          label="History"
          title="Continued in a new agent; this session is read-only"
          sx={{
            height: uiSize(18),
            flexShrink: 0,
            fontSize: UI_TYPE.xs,
            border: "1px solid transparent",
            boxShadow: "none",
            color: "text.secondary",
            bgcolor: (theme) =>
              cssTint(tokenVar("text.secondary"), theme.palette.mode === "dark" ? 0.22 : 0.14),
            "& .MuiChip-label": { px: uiSize(6) },
          }}
        />
      )}
      {session.forked_from && (
        <Chip
          data-session-forked
          size="small"
          variant="outlined"
          label="Fork"
          title="Forks an earlier session's conversation with the same agent"
          sx={{
            height: uiSize(18),
            fontSize: UI_TYPE.xs,
            flexShrink: 0,
            "& .MuiChip-label": { px: uiSize(6) },
          }}
        />
      )}
      <SessionUpdateBadge session={s} />
      <SessionObligationBadge sessionId={session.id} />
      <SessionProjectionBadge sessionId={session.id} />
      {(session.system || (session.origin ?? "api") !== "web") && (
        <Chip
          size="small"
          label={session.system ? "System" : "External"}
          color={session.system ? "secondary" : "default"}
          sx={{
            height: uiSize(18),
            fontSize: UI_TYPE.xs,
            flexShrink: 0,
            "& .MuiChip-label": { px: uiSize(6) },
          }}
        />
      )}
      <ScheduleBadge meta={session} />
    </Stack>
  );
}
