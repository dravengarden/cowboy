import { cssTint, tokenVar } from "../ui/themes/variables";
import {
  CallSplitOutlined,
  ChevronRight,
  ExpandMore,
  FolderOutlined,
  MoreVert,
  NorthEastRounded,
  PendingActionsOutlined,
  SubdirectoryArrowRightOutlined,
  UnfoldLess,
  UnfoldMore,
} from "@mui/icons-material";
import {
  Box,
  Chip,
  CircularProgress,
  IconButton,
  Stack,
  type Theme,
  Typography,
} from "@mui/material";
import type React from "react";
import { Suspense } from "react";
import { desktopListItemSx } from "../desktop/DesktopEmbeddedControl";
import { HintTooltip } from "../HintTooltip";
import { DelayedNetworkProgress } from "../NetworkActionFeedback";
import type { SessionMeta } from "../protocol";
import { ReliableListItemButton } from "../ReliableListItemButton";
import { StatusDot } from "../SessionStatusDot";
import type { SessionChildOverflowRow, SessionChildRow } from "../sessionTree";
import { desktopSize, glyphSize } from "../surface/desktopSize";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";
import type { summarizeSessionChildren } from "./sessionChildGroups";
import { prefetchSessionRowTail } from "./sessionListActions";
import type { SessionListRowsContext } from "./SessionListRows";
import { CURRENT_ROW_FILL, SessionRowMemo } from "./sessionListRowStyles";
import { DesktopSessionShortcut } from "./SessionListTopBar";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export type SessionChildSummary = ReturnType<typeof summarizeSessionChildren>;

export function SessionChildFoldBadge({
  parentId,
  summary,
  expanded,
  desktop,
  onToggle,
}: {
  parentId: string;
  summary: SessionChildSummary;
  expanded: boolean;
  desktop: boolean;
  onToggle: (parentId: string) => void;
}): React.JSX.Element | null {
  const total = summary.tasks + summary.forks;
  if (total === 0) return null;
  const tone = summary.attention > 0 ? "warning" : summary.active > 0 ? "active" : "idle";
  const label = `${expanded ? "Collapse" : "Expand"} ${String(total)} linked ${total === 1 ? "session" : "sessions"}`;
  const trigger = (event: React.SyntheticEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    onToggle(parentId);
  };
  return (
    <Box
      component="span"
      role="button"
      tabIndex={0}
      data-session-child-fold={parentId}
      data-session-child-fold-tone={tone}
      aria-expanded={expanded}
      aria-label={label}
      onPointerDown={(event): void => {
        event.stopPropagation();
      }}
      onClick={trigger}
      onKeyDown={(event): void => {
        if (event.key === "Enter" || event.key === " ") trigger(event);
      }}
      sx={(theme: Theme) => {
        const dark = theme.palette.mode === "dark";
        const palette =
          tone === "warning"
            ? {
                color: theme.palette.warning.main,
                bgcolor: cssTint(tokenVar("status.warning.solid"), dark ? 0.2 : 0.12),
                borderColor: cssTint(tokenVar("status.warning.solid"), dark ? 0.45 : 0.35),
              }
            : tone === "active"
              ? {
                  color: theme.palette.primary.main,
                  bgcolor: cssTint(tokenVar("accent.solid"), dark ? 0.18 : 0.1),
                  borderColor: cssTint(tokenVar("accent.solid"), dark ? 0.42 : 0.3),
                }
              : {
                  color: theme.palette.text.secondary,
                  bgcolor: theme.palette.action.hover,
                  borderColor: theme.palette.divider,
                };
        return {
          display: "inline-flex",
          alignItems: "center",
          gap: desktop ? uiSize(3) : "3px",
          px: desktop ? uiSize(5) : "6px",
          height: desktop ? uiSize(18) : `max(22px, ${glyphSize(22)})`,
          borderRadius: `${UI_RADIUS.inset}px`,
          border: "1px solid",
          fontFamily: MONO,
          fontSize: desktop ? UI_TYPE.xs : "0.7rem",
          fontWeight: UI_WEIGHT.strong,
          lineHeight: 1,
          flexShrink: 0,
          cursor: "pointer",
          userSelect: "none",
          whiteSpace: "nowrap",
          touchAction: "manipulation",
          ...palette,
          "&:hover": {
            bgcolor:
              tone === "warning"
                ? cssTint(tokenVar("status.warning.solid"), dark ? 0.28 : 0.18)
                : tone === "active"
                  ? cssTint(tokenVar("accent.solid"), dark ? 0.26 : 0.16)
                  : theme.palette.action.selected,
          },
          "&:focus-visible": {
            outline: `2px solid ${theme.palette.primary.main}`,
            outlineOffset: 1,
          },
        };
      }}
    >
      {summary.tasks > 0 && (
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: "2px" }}>
          {summary.active > 0 && (
            <CircularProgress
              data-session-child-fold-spinner="true"
              size={desktopSize(9)}
              thickness={6}
              disableShrink
              color="inherit"
              aria-hidden
              sx={{ flexShrink: 0 }}
            />
          )}
          <span>↳ {summary.tasks}</span>
        </Box>
      )}
      {summary.forks > 0 && (
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center" }}>
          ⑂ {summary.forks}
        </Box>
      )}
      {expanded ? (
        <ExpandMore sx={{ fontSize: "0.875rem", ml: "-1px" }} />
      ) : (
        <ChevronRight sx={{ fontSize: "0.875rem", ml: "-1px" }} />
      )}
    </Box>
  );
}

function ChildLeadingGlyph({ row }: { row: SessionChildRow }): React.JSX.Element {
  const s = row.session;
  if (row.needsAttention) {
    return (
      <PendingActionsOutlined
        data-session-child-glyph="attention"
        sx={{ fontSize: "0.95rem", color: "warning.main", flexShrink: 0 }}
      />
    );
  }
  const active =
    s.status === "busy" ||
    s.status === "starting" ||
    (s.awaiting?.delegations ?? 0) > 0 ||
    (s.background_tasks ?? 0) > 0;
  if (active) {
    return (
      <StatusDot
        status={s.status}
        awaiting={s.awaiting}
        backgroundTasks={s.background_tasks}
        providerUpdate={s.provider_update}
        resourceWait={s.resource_wait}
      />
    );
  }
  if (row.relation === "forked") {
    return (
      <CallSplitOutlined
        data-session-child-glyph="forked"
        sx={{
          fontSize: "0.9rem",
          color: s.status === "running" ? "text.secondary" : "text.disabled",
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <SubdirectoryArrowRightOutlined
      data-session-child-glyph="task"
      sx={{
        fontSize: "0.9rem",
        color: s.status === "running" ? "success.main" : "text.disabled",
        flexShrink: 0,
      }}
    />
  );
}

function showTaskIdCue(title: string, taskId: string | undefined): boolean {
  const trimmed = taskId?.trim();
  if (!trimmed) return false;
  return !title.toLowerCase().includes(trimmed.toLowerCase());
}

function buildChildRowSx({
  row,
  ctx,
  selected,
  deleting,
  pulse,
}: {
  row: SessionChildRow;
  ctx: SessionListRowsContext;
  selected: boolean;
  deleting: boolean;
  pulse: unknown;
}): Record<string, unknown> {
  const { desktop, styles } = ctx;
  return {
    ...(desktop && desktopListItemSx()),
    ...styles.flushRowSx,
    ...styles.treeGuideSx(row.depth),
    ...styles.rowIndentSx(row.depth, 10, 8),
    minHeight: desktop ? 30 : 40,
    py: desktop ? 0.25 : 0.5,
    pr: styles.ROW_END_PR,
    gap: 0.75,
    ...(desktop &&
      selected && {
        "&&.Mui-selected, &&[data-desktop-current='true']": {
          bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), CURRENT_ROW_FILL),
          boxShadow: "none",
        },
        "&&.Mui-selected:hover, &&[data-desktop-current='true']:hover": {
          bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), CURRENT_ROW_FILL + 0.04),
        },
      }),
    "@media (pointer: fine) and (hover: hover)": {
      ...(styles.rowIndentSx(row.depth, 10, 8)[
        "@media (pointer: fine) and (hover: hover)"
      ] as Record<string, unknown>),
      pr: 0,
      py: 0.125,
      minHeight: 28,
    },
    ...(deleting && { pointerEvents: "none", opacity: 0.55 }),
    ...(pulse as Record<string, unknown> | undefined),
  };
}

function ChildRowTrailingControls({
  row,
  ctx,
  deleting,
  menuOpen,
}: {
  row: SessionChildRow;
  ctx: SessionListRowsContext;
  deleting: boolean;
  menuOpen: boolean;
}): React.JSX.Element {
  const s = row.session;
  const { desktop } = ctx;
  return (
    <>
      {desktop && !deleting && (
        <HintTooltip
          title="Detach to top-level"
          placement="left"
          enterDelay={500}
          enterNextDelay={500}
        >
          <IconButton
            disableRipple={desktop}
            className="cowboy-session-actions"
            data-session-child-detach={s.id}
            aria-label={`Detach ${s.title} to top-level`}
            onPointerDown={(event): void => {
              event.stopPropagation();
            }}
            onClick={(event): void => {
              event.stopPropagation();
              ctx.detachChildSession(s.id);
            }}
            sx={{
              width: desktopSize(32),
              height: desktopSize(32),
              flexShrink: 0,
              color: "text.secondary",
            }}
          >
            <NorthEastRounded sx={{ fontSize: "0.95rem" }} />
          </IconButton>
        </HintTooltip>
      )}
      <HintTooltip
        title={desktop && !deleting ? "Actions" : ""}
        detail="M move to · I rename"
        shortcut="S"
        placement="left"
        enterDelay={600}
        enterNextDelay={600}
      >
        <IconButton
          disableRipple={desktop}
          className="cowboy-session-actions"
          aria-label={deleting ? `Deleting ${s.title}` : `row actions ${s.id}`}
          disabled={deleting}
          data-menu-open={menuOpen ? "true" : undefined}
          onPointerDown={(event): void => {
            event.stopPropagation();
          }}
          onClick={(event): void => {
            event.stopPropagation();
            if (deleting) return;
            ctx.setMenuAnchor({ row: s, el: event.currentTarget });
          }}
          sx={{
            width: desktopSize(36),
            height: desktopSize(36),
            flexShrink: 0,
            position: "relative",
          }}
        >
          {deleting ? (
            <DelayedNetworkProgress size={desktopSize(16)} />
          ) : (
            <MoreVert sx={{ fontSize: "1.25rem" }} />
          )}
        </IconButton>
      </HintTooltip>
    </>
  );
}

export function SessionListChildRow({
  row,
  ctx,
}: {
  row: SessionChildRow;
  ctx: SessionListRowsContext;
}): React.JSX.Element {
  const s = row.session;
  const { desktop, activeId, pinned } = ctx;
  const deleting = ctx.deletingSessionIds.has(s.id) || s.closing === true;
  const menuOpen = ctx.menuAnchor?.row.id === s.id;
  const pulse = ctx.fold.pulseSx(s.id);
  const selected = s.id === activeId;
  const taskIdCue = showTaskIdCue(s.title, s.delegation_task_id)
    ? s.delegation_task_id?.trim()
    : undefined;
  return (
    <SessionRowMemo
      key={s.id}
      deps={[
        s,
        selected,
        deleting,
        row.relation,
        row.needsAttention,
        row.depth,
        row.parentId,
        desktop,
        pinned,
        menuOpen,
        ctx.mobileDrawer,
        pulse === undefined ? null : (pulse as { animation?: string }).animation,
      ]}
      render={() => (
        <ReliableListItemButton
          disableRipple={desktop}
          key={s.id}
          data-haptic="selection"
          data-desktop-item={s.id}
          data-desktop-session-row={desktop ? "true" : undefined}
          data-desktop-current={desktop && selected ? "true" : undefined}
          data-desktop-pin-active={desktop && pinned ? "true" : undefined}
          data-session-child-row={s.id}
          data-session-child-parent={row.parentId}
          data-session-child-relation={row.relation}
          data-session-child-attention={row.needsAttention ? "true" : undefined}
          data-session-deleting={deleting ? "true" : undefined}
          aria-busy={deleting || undefined}
          aria-disabled={deleting || undefined}
          ref={ctx.sortable.registerItem(s.id)}
          style={ctx.sortable.itemStyle(s.id)}
          selected={selected}
          onPointerEnter={
            desktop
              ? (event): void => {
                  if (
                    ctx.scrollingRef.current ||
                    event.pointerType !== "mouse" ||
                    s.id === ctx.rowLive.current.activeId
                  ) {
                    return;
                  }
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
          sx={buildChildRowSx({ row, ctx, selected, deleting, pulse })}
        >
          <Stack direction="row" alignItems="center" spacing={0.625} sx={{ flex: 1, minWidth: 0 }}>
            <ChildLeadingGlyph row={row} />
            {taskIdCue && (
              <Box
                component="span"
                data-session-child-task-id={taskIdCue}
                sx={{
                  fontFamily: MONO,
                  fontSize: "0.6875rem",
                  fontWeight: 650,
                  color: "text.secondary",
                  flexShrink: 0,
                }}
              >
                {taskIdCue}
              </Box>
            )}
            <Typography
              variant="body2"
              noWrap
              sx={{
                flex: 1,
                minWidth: 0,
                fontSize: desktop ? "0.8125rem" : "0.875rem",
                fontWeight: selected ? 600 : 450,
                color: selected || row.needsAttention ? "text.primary" : "text.secondary",
              }}
            >
              {s.title}
            </Typography>
            {row.relation === "forked" &&
              (row.needsAttention || s.status === "busy" || s.status === "starting") && (
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    fontFamily: MONO,
                    fontSize: "0.6875rem",
                    color: "text.secondary",
                    flexShrink: 0,
                  }}
                >
                  ⑂
                </Box>
              )}
          </Stack>
          <ChildRowTrailingControls row={row} ctx={ctx} deleting={deleting} menuOpen={menuOpen} />
        </ReliableListItemButton>
      )}
    />
  );
}

export function SessionListChildOverflowRow({
  row,
  rowKey,
  ctx,
}: {
  row: SessionChildOverflowRow;
  rowKey: string;
  ctx: SessionListRowsContext;
}): React.JSX.Element {
  const { desktop, styles } = ctx;
  const showFewer = row.expandedAll && row.hiddenCount === 0;
  const label = showFewer ? "Show fewer" : `Show ${String(row.hiddenCount)} more`;
  return (
    <ReliableListItemButton
      disableRipple={desktop}
      key={rowKey}
      data-haptic="selection"
      data-desktop-item={rowKey}
      data-session-child-overflow={row.parentId}
      data-expanded-all={row.expandedAll ? "true" : "false"}
      ref={ctx.sortable.registerItem(rowKey)}
      style={ctx.sortable.itemStyle(rowKey)}
      onActivate={(): void => ctx.toggleChildShowAll(row.parentId)}
      sx={{
        ...(desktop && desktopListItemSx()),
        ...styles.flushRowSx,
        ...styles.treeGuideSx(row.depth),
        ...styles.rowIndentSx(row.depth, 10, 8),
        minHeight: desktop ? 26 : 36,
        py: 0.25,
        pr: styles.ROW_END_PR,
        gap: 0.5,
        color: "text.secondary",
        "@media (pointer: fine) and (hover: hover)": {
          ...(styles.rowIndentSx(row.depth, 10, 8)[
            "@media (pointer: fine) and (hover: hover)"
          ] as Record<string, unknown>),
          pr: 0,
          py: 0.125,
          minHeight: 24,
        },
      }}
    >
      {showFewer ? (
        <UnfoldLess sx={{ fontSize: "0.875rem", flexShrink: 0 }} />
      ) : (
        <UnfoldMore sx={{ fontSize: "0.875rem", flexShrink: 0 }} />
      )}
      <Typography variant="caption" noWrap sx={{ fontWeight: 550 }}>
        {label}
      </Typography>
    </ReliableListItemButton>
  );
}

export function SessionRowTrailingControls({
  s,
  ctx,
  deleting,
  jumpLabel,
  childSummary,
  childrenExpanded,
}: {
  s: SessionMeta;
  ctx: SessionListRowsContext;
  deleting: boolean;
  jumpLabel: string | undefined;
  childSummary: SessionChildSummary | undefined;
  childrenExpanded: boolean;
}): React.JSX.Element {
  const { desktop, sortable } = ctx;
  return (
    <>
      {sortable.drag?.id === s.id && (
        <Chip
          size="small"
          color="primary"
          icon={
            ctx.dropFolderName ? (
              <FolderOutlined sx={{ fontSize: "0.95rem !important" }} />
            ) : undefined
          }
          label={ctx.dropFolderName ?? "Global · top level"}
          data-session-drop-destination
          sx={{
            position: "absolute",
            top: -10,
            right: 48,
            zIndex: 1,
            boxShadow: 2,
            pointerEvents: "none",
            maxWidth: "9rem",
            height: "1.5rem",
            fontSize: "0.75rem",
            fontWeight: 650,
            "& .MuiChip-label": { overflow: "hidden", textOverflow: "ellipsis" },
          }}
        />
      )}
      {childSummary && (
        <SessionChildFoldBadge
          parentId={s.id}
          summary={childSummary}
          expanded={childrenExpanded}
          desktop={desktop}
          onToggle={ctx.toggleChildExpanded}
        />
      )}
      {jumpLabel && (
        <Suspense fallback={null}>
          <DesktopSessionShortcut label={jumpLabel} />
        </Suspense>
      )}
      <HintTooltip
        title={desktop && !deleting ? "Actions" : ""}
        detail="M move to · I rename"
        shortcut="S"
        placement="left"
        enterDelay={600}
        enterNextDelay={600}
      >
        <IconButton
          disableRipple={desktop}
          className="cowboy-session-actions"
          aria-label={deleting ? `Deleting ${s.title}` : `row actions ${s.id}`}
          disabled={deleting}
          data-menu-open={ctx.menuAnchor?.row.id === s.id ? "true" : undefined}
          onClick={(e): void => {
            e.stopPropagation();
            if (deleting) return;
            ctx.setMenuAnchor({ row: s, el: e.currentTarget });
          }}
          sx={{
            ml: 0.5,
            width: desktopSize(44),
            height: desktopSize(44),
            flexShrink: 0,
            position: "relative",
          }}
        >
          {deleting ? (
            <DelayedNetworkProgress size={desktopSize(18)} />
          ) : (
            <MoreVert sx={{ fontSize: "1.5rem" }} />
          )}
        </IconButton>
      </HintTooltip>
    </>
  );
}
