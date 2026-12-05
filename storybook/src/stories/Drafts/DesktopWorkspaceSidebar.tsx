import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase, Tooltip } from "@mui/material";
import {
  AddRounded,
  ArticleOutlined,
  EditNoteOutlined,
  AutoAwesomeOutlined,
  CreateNewFolderOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  CloudOffOutlined,
  DataUsageOutlined,
  HelpOutlineOutlined,
  HourglassTopOutlined,
  LockOpenOutlined,
  PanToolOutlined,
  PauseCircleOutlineOutlined,
  PauseOutlined,
  SensorsOutlined,
  StickyNote2Outlined,
  UpgradeOutlined,
  CallSplitOutlined,
  ChevronRightOutlined,
  DeleteOutlineOutlined,
  DescriptionOutlined,
  ExpandLessOutlined,
  ExpandMoreOutlined,
  FolderOutlined,
  LanguageOutlined,
  OpenInNewOutlined,
  RestoreFromTrashOutlined,
  ScheduleOutlined,
  SearchOutlined,
  StorageOutlined,
  SubdirectoryArrowRightOutlined,
} from "@mui/icons-material";
import {
  Action,
  LoadingMark,
  Navigator,
  Stack,
  ChoiceMenu,
  Keycap,
  MicroBadge,
  MicroBadgeLine,
  StatusBadge,
  StatusDot,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  useUiTokens,
} from "@cowboy/web/ui";
import type {
  AttachedChildSession,
  AutomationFixture,
  PromptTarget,
  RowBadgeIcon,
  TrashItemFixture,
  WorkspaceGroup,
  WorkspaceItem,
  WorkspaceItemKind,
} from "./cockpitFixtures";

export const DND_WORKSPACE_ITEM = "application/x-cowboy-workspace-item";
export const DND_SESSION_DRAFT = "application/x-cowboy-session-draft";
export const DND_T2_TAB = "application/x-cowboy-t2-tab";

type DropCue =
  | { kind: "workspace"; workspaceId: string; label: string }
  | { kind: "before"; workspaceId: string; itemId: string }
  | { kind: "after"; workspaceId: string; itemId: string }
  | { kind: "copy-to-session"; workspaceId: string; itemId: string; label: string }
  | null;

type CreateKind = "session" | "draft" | "folder" | "browser";

/** Unordered create targets get mnemonic keys: `␣NS`, `␣ND`, `␣NF`, `␣NB`. */
const CREATE_OPTIONS = [
  {
    id: "session",
    title: "Session",
    key: "S",
    detail: "New agent session",
    icon: <AutoAwesomeOutlined sx={{ fontSize: "1rem" }} />,
  },
  {
    id: "draft",
    title: "Draft",
    key: "D",
    detail: "Document, no agent",
    icon: <DescriptionOutlined sx={{ fontSize: "1rem" }} />,
  },
  {
    id: "folder",
    title: "Folder",
    key: "F",
    detail: "Group sessions and drafts",
    icon: <CreateNewFolderOutlined sx={{ fontSize: "1rem" }} />,
  },
  {
    id: "browser",
    title: "Remote browser",
    key: "B",
    detail: "Isolated browser on a machine",
    icon: <LanguageOutlined sx={{ fontSize: "1rem" }} />,
  },
] as const satisfies readonly {
  id: CreateKind;
  title: string;
  key: string;
  detail: string;
  icon: React.JSX.Element;
}[];

const ROW_BADGE_ICON: Record<RowBadgeIcon, React.JSX.Element> = {
  approval: <PanToolOutlined />,
  question: <HelpOutlineOutlined />,
  interrupted: <PauseCircleOutlineOutlined />,
  paused: <PauseOutlined />,
  background: <HourglassTopOutlined />,
  update: <UpgradeOutlined />,
  schedule: <ScheduleOutlined />,
  context: <DataUsageOutlined />,
  workers: <SubdirectoryArrowRightOutlined />,
  fork: <CallSplitOutlined />,
  armed: <LockOpenOutlined />,
  live: <SensorsOutlined />,
  notes: <StickyNote2Outlined />,
  offline: <CloudOffOutlined />,
};

function itemKindGlyph(
  kind: WorkspaceItemKind,
  running?: boolean,
  tone?: WorkspaceItem["tone"],
): React.JSX.Element {
  if (kind === "session") {
    return running ? (
      <LoadingMark tone="accent" size={12} />
    ) : (
      <StatusDot tone={tone ?? "neutral"} size={7} />
    );
  }
  if (kind === "draft") return <EditNoteOutlined sx={{ fontSize: "0.9rem" }} />;
  if (kind === "doc") return <ArticleOutlined sx={{ fontSize: "0.9rem" }} />;
  if (kind === "remote") return <LanguageOutlined sx={{ fontSize: "0.9rem" }} />;
  return <StorageOutlined sx={{ fontSize: "0.9rem" }} />;
}

export type SidebarView = "workspaces" | "automations" | "trash";

export interface DesktopWorkspaceSidebarProps {
  focused: boolean;
  /** Activity-bar view (`␣S1` Workspace, `␣S2` Automations, `␣S3` Trash). */
  view: SidebarView;
  onViewChange: (view: SidebarView) => void;
  workspaces: readonly WorkspaceGroup[];
  automations: readonly AutomationFixture[];
  trashItems: readonly TrashItemFixture[];
  activeItemId: string;
  cursorItemId?: string | undefined;
  filterOpen: boolean;
  filterQuery: string;
  onActivate: () => void;
  onFilterOpenChange: (open: boolean) => void;
  onFilterQueryChange: (q: string) => void;
  onSelectItem: (item: WorkspaceItem, workspaceId: string) => void;
  onSelectAttachedChild?: ((child: AttachedChildSession) => void) | undefined;
  onDetachChildToWorkspace?:
    | ((childId: PromptTarget, targetWorkspaceId: string) => void)
    | undefined;
  onMoveOrReorderItem: (
    sourceWorkspaceId: string,
    itemId: string,
    targetWorkspaceId: string,
    targetItemId: string | null,
    position: "before" | "after" | "append",
  ) => void;
  onCopyDraftToSession: (
    sourceWorkspaceId: string,
    draftItem: WorkspaceItem,
    targetSession: WorkspaceItem,
    moveToTrash: boolean,
  ) => void;
  onPromoteSessionDraftToWorkspace: (draftId: string, text: string, workspaceId: string) => void;
  onRestoreTrashItem: (item: TrashItemFixture) => void;
  onOpenGlobalPicker: () => void;
  onNotify: (msg: string) => void;
  /** Create menu (`␣N`), opened by the cockpit's leader handler. */
  createMenuOpen?: boolean | undefined;
  onCreateMenuOpenChange?: ((open: boolean) => void) | undefined;
}

/**
 * Workspace-First Desktop Navigator Sidebar:
 * - Zero top 5-tab rail: all project resources (Sessions, Drafts, Remote, DB)
 *   live together inside their Workspace (`Cowboy`, `Garden`, `Stormbird`, `Inbox`).
 * - Global utilities (`Automations`, `Trash`, `Settings`) anchor cleanly at the
 *   bottom utility bar; Trash stays collapsed by default and restores to origin.
 * - Track 1 (reorder / cross-workspace move) & Track 2 (Draft → Session copy,
 *   Session Draft → Workspace promote) with mutually exclusive drop indicators.
 */
export function DesktopWorkspaceSidebar({
  focused,
  view: utilityMode,
  onViewChange: setUtilityMode,
  workspaces,
  automations,
  trashItems,
  activeItemId,
  cursorItemId,
  filterOpen,
  filterQuery,
  onActivate,
  onFilterOpenChange,
  onFilterQueryChange,
  onSelectItem,
  onSelectAttachedChild,
  onDetachChildToWorkspace,
  onMoveOrReorderItem,
  onCopyDraftToSession,
  onPromoteSessionDraftToWorkspace,
  onRestoreTrashItem,
  onOpenGlobalPicker,
  onNotify,
  createMenuOpen,
  onCreateMenuOpenChange,
}: DesktopWorkspaceSidebarProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const effectiveCursorId = cursorItemId ?? activeItemId;
  const createTarget =
    workspaces.find((w) => w.items.some((i) => i.id === effectiveCursorId)) ??
    workspaces.find((w) => w.id === focusWorkspaceId) ??
    workspaces[0];
  const createIn = (kind: CreateKind, workspaceId: string | undefined) => {
    const ws = workspaces.find((w) => w.id === workspaceId);
    const what = CREATE_OPTIONS.find((o) => o.id === kind)?.title ?? kind;
    onNotify(`New ${what.toLowerCase()} in ${ws?.name ?? "workspace"}`);
  };

  useEffect(() => {
    if (!focused) return;
    const el = document.querySelector<HTMLElement>(
      '[data-ui-workspace-item][data-ui-cursor="true"]',
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [effectiveCursorId, focused]);
  const [focusWorkspaceId, setFocusWorkspaceId] = useState<string | null>(null);
  const [dropCue, setDropCue] = useState<DropCue>(null);
  const [draggingMeta, setDraggingMeta] = useState<{
    workspaceId: string;
    item: WorkspaceItem;
  } | null>(null);
  const draggingMetaRef = useRef<{ workspaceId: string; item: WorkspaceItem } | null>(null);
  const expandTimerRef = useRef<number | null>(null);

  const clearExpandTimer = () => {
    if (expandTimerRef.current !== null) {
      globalThis.clearTimeout(expandTimerRef.current);
      expandTimerRef.current = null;
    }
  };

  const toggleWorkspaceFold = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const query = filterQuery.trim().toLowerCase();
  const visibleWorkspaces = workspaces
    .filter((ws) => !focusWorkspaceId || ws.id === focusWorkspaceId)
    .map((ws) => ({
      ...ws,
      items: query
        ? ws.items.filter(
            (i) =>
              i.title.toLowerCase().includes(query) ||
              i.subtitle.toLowerCase().includes(query) ||
              i.kind.includes(query) ||
              ws.name.toLowerCase().includes(query),
          )
        : ws.items,
    }))
    .filter((ws) => !query || ws.items.length > 0);

  const handleWorkspaceDrop = (e: React.DragEvent, targetWorkspaceId: string) => {
    e.preventDefault();
    clearExpandTimer();
    setDropCue(null);

    const t2TabRaw = e.dataTransfer.getData(DND_T2_TAB);
    if (
      t2TabRaw &&
      (t2TabRaw === "worker-m1" || t2TabRaw === "worker-m2a" || t2TabRaw === "fork1")
    ) {
      onDetachChildToWorkspace?.(t2TabRaw, targetWorkspaceId);
      setDraggingMeta(null);
      draggingMetaRef.current = null;
      return;
    }

    const sessionDraftRaw = e.dataTransfer.getData(DND_SESSION_DRAFT);
    if (sessionDraftRaw) {
      try {
        const parsed = JSON.parse(sessionDraftRaw) as { id: string; text: string };
        onPromoteSessionDraftToWorkspace(parsed.id, parsed.text, targetWorkspaceId);
      } catch {
        // ignore malformed drag payload
      }
      return;
    }

    const wsItemRaw = e.dataTransfer.getData(DND_WORKSPACE_ITEM);
    if (wsItemRaw) {
      try {
        const parsed = JSON.parse(wsItemRaw) as { workspaceId: string; itemId: string };
        onMoveOrReorderItem(parsed.workspaceId, parsed.itemId, targetWorkspaceId, null, "append");
      } catch {
        // ignore malformed drag payload
      }
    }
    setDraggingMeta(null);
    draggingMetaRef.current = null;
  };

  const handleItemDragOver = (
    e: React.DragEvent,
    targetWorkspaceId: string,
    targetItem: WorkspaceItem,
  ) => {
    const types = Array.from(e.dataTransfer.types);
    if (
      !types.includes(DND_WORKSPACE_ITEM) &&
      !types.includes(DND_SESSION_DRAFT) &&
      !types.includes(DND_T2_TAB)
    )
      return;
    e.preventDefault();
    e.stopPropagation();

    if (types.includes(DND_T2_TAB)) {
      setDropCue({
        kind: "workspace",
        workspaceId: targetWorkspaceId,
        label: "Detach to Standalone",
      });
      return;
    }

    if (types.includes(DND_SESSION_DRAFT)) {
      setDropCue({
        kind: "workspace",
        workspaceId: targetWorkspaceId,
        label: "Promote to Workspace Doc",
      });
      return;
    }

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
    const activeDrag = draggingMetaRef.current ?? draggingMeta;
    const isDraftOntoSession =
      activeDrag?.item.kind === "draft" &&
      targetItem.kind === "session" &&
      activeDrag.item.id !== targetItem.id;

    if (isDraftOntoSession && ratio >= 0.25 && ratio <= 0.75) {
      setDropCue({
        kind: "copy-to-session",
        workspaceId: targetWorkspaceId,
        itemId: targetItem.id,
        label: e.altKey ? "Move to Session Drafts" : "Copy to Session Drafts",
      });
    } else if (ratio < 0.5) {
      setDropCue({ kind: "before", workspaceId: targetWorkspaceId, itemId: targetItem.id });
    } else {
      setDropCue({ kind: "after", workspaceId: targetWorkspaceId, itemId: targetItem.id });
    }
  };

  const handleItemDrop = (
    e: React.DragEvent,
    targetWorkspaceId: string,
    targetItem: WorkspaceItem,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const currentCue = dropCue;
    setDropCue(null);

    const t2TabRaw = e.dataTransfer.getData(DND_T2_TAB);
    if (
      t2TabRaw &&
      (t2TabRaw === "worker-m1" || t2TabRaw === "worker-m2a" || t2TabRaw === "fork1")
    ) {
      onDetachChildToWorkspace?.(t2TabRaw, targetWorkspaceId);
      setDraggingMeta(null);
      draggingMetaRef.current = null;
      return;
    }

    const sessionDraftRaw = e.dataTransfer.getData(DND_SESSION_DRAFT);
    if (sessionDraftRaw) {
      try {
        const parsed = JSON.parse(sessionDraftRaw) as { id: string; text: string };
        onPromoteSessionDraftToWorkspace(parsed.id, parsed.text, targetWorkspaceId);
      } catch {
        // ignore
      }
      setDraggingMeta(null);
      draggingMetaRef.current = null;
      return;
    }

    const wsItemRaw = e.dataTransfer.getData(DND_WORKSPACE_ITEM);
    if (!wsItemRaw) {
      setDraggingMeta(null);
      draggingMetaRef.current = null;
      return;
    }
    try {
      const parsed = JSON.parse(wsItemRaw) as { workspaceId: string; itemId: string };
      if (parsed.itemId === targetItem.id) {
        setDraggingMeta(null);
        draggingMetaRef.current = null;
        return;
      }
      const srcWs = workspaces.find((w) => w.id === parsed.workspaceId);
      const srcItem = srcWs?.items.find((i) => i.id === parsed.itemId);
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
      const shouldCopyToSession =
        Boolean(srcItem && srcItem.kind === "draft" && targetItem.kind === "session") &&
        (currentCue?.kind === "copy-to-session" || (ratio >= 0.25 && ratio <= 0.75));
      if (shouldCopyToSession && srcItem) {
        onCopyDraftToSession(parsed.workspaceId, srcItem, targetItem, e.altKey);
      } else {
        const pos =
          currentCue?.kind === "before"
            ? "before"
            : currentCue?.kind === "after"
              ? "after"
              : ratio < 0.5
                ? "before"
                : "after";
        onMoveOrReorderItem(
          parsed.workspaceId,
          parsed.itemId,
          targetWorkspaceId,
          targetItem.id,
          pos,
        );
      }
    } catch {
      // ignore
    }
    setDraggingMeta(null);
    draggingMetaRef.current = null;
  };

  return (
    <Navigator
      focused={focused}
      onActivate={onActivate}
      views={[
        {
          id: "workspaces",
          label: "Workspace",
          icon: <FolderOutlined sx={{ fontSize: "1rem" }} />,
          shortcut: "␣S1",
        },
        {
          id: "automations",
          label: "Automations",
          icon: <ScheduleOutlined sx={{ fontSize: "1rem" }} />,
          shortcut: "␣S2",
          count: automations.length,
        },
        {
          id: "trash",
          label: "Trash",
          icon: <DeleteOutlineOutlined sx={{ fontSize: "1rem" }} />,
          shortcut: "␣S3",
          count: trashItems.length,
        },
      ]}
      activeViewId={utilityMode}
      onViewChange={(id) => setUtilityMode(id as SidebarView)}
      title={
        utilityMode === "workspaces"
          ? focusWorkspaceId
            ? `WORKSPACE · ${workspaces.find((w) => w.id === focusWorkspaceId)?.name.toUpperCase() ?? ""}`
            : "WORKSPACES"
          : utilityMode === "automations"
            ? "AUTOMATIONS"
            : "TRASH"
      }
      filterOpen={utilityMode === "workspaces" ? filterOpen : false}
      filterQuery={filterQuery}
      filterPlaceholder="Filter workspaces & items…"
      filterIcon={<SearchOutlined sx={{ fontSize: "0.86rem" }} />}
      onFilterOpenChange={
        utilityMode === "workspaces"
          ? (open) => {
              onFilterOpenChange(open);
              if (open) onActivate();
            }
          : undefined
      }
      onFilterQueryChange={onFilterQueryChange}
      headerActions={
        utilityMode !== "workspaces" ? undefined : (
          // Create (FOCUS.md "Create"): `␣N` then a mnemonic letter. Lands in the
          // folder under the cursor, else the focused folder, else the first.
          <ChoiceMenu
            label={`New in ${createTarget?.name ?? "workspace"}`}
            chord="␣N"
            triggerIcon={<AddRounded sx={{ fontSize: "1rem" }} />}
            options={CREATE_OPTIONS}
            onChange={(kind) => createIn(kind, createTarget?.id)}
            open={createMenuOpen ?? false}
            onOpenChange={(open) => onCreateMenuOpenChange?.(open)}
          />
        )
      }
    >
      {utilityMode === "automations" ? (
        <Stack gap="xs" sx={{ pt: "4px" }} data-ui-sidebar-view="automations">
          <Text role="micro" tone="muted" sx={{ px: "6px" }}>
            Cross-workspace scheduler — runs associate back to their target Workspace.
          </Text>
          {automations.map((rule) => (
            <ButtonBase
              key={rule.id}
              onClick={() => onNotify(`Opened Automation "${rule.title}" (${rule.workspaceName})`)}
              sx={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                px: "8px",
                py: "7px",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: tokens.surface.panel,
                border: `1px solid ${tokens.border.subtle}`,
                textAlign: "left",
                "&:hover": { borderColor: tokens.accent.softBorder },
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Text role="caption" weight={630} as="div" truncate>
                  {rule.title}
                </Text>
                <Text
                  role="micro"
                  tone="muted"
                  truncate
                >{`${rule.workspaceName} · ${rule.schedule}`}</Text>
              </Box>
              <StatusBadge label={rule.status} tone={rule.tone} size="xs" />
            </ButtonBase>
          ))}
        </Stack>
      ) : utilityMode === "trash" ? (
        <Stack gap="xs" sx={{ pt: "4px" }} data-ui-sidebar-view="trash">
          <Text role="micro" tone="muted" sx={{ px: "6px" }}>
            Collapsed by default · Restore places each item back into its original Workspace.
          </Text>
          {trashItems.length === 0 ? (
            <Text role="caption" tone="muted" sx={{ px: "6px", py: "10px" }}>
              Trash is empty.
            </Text>
          ) : (
            trashItems.map((item) => (
              <Box
                key={item.id}
                data-ui-trash-item={item.id}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "6px",
                  px: "8px",
                  py: "7px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: tokens.surface.panel,
                  border: `1px solid ${tokens.border.subtle}`,
                }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Text role="caption" weight={620} as="div" truncate>
                    {item.title}
                  </Text>
                  <Text
                    role="micro"
                    tone="muted"
                    truncate
                  >{`From ${item.originalWorkspaceName} · ${item.meta}`}</Text>
                </Box>
                <Action
                  variant="subtle"
                  icon={<RestoreFromTrashOutlined sx={{ fontSize: "0.85rem" }} />}
                  onClick={() => onRestoreTrashItem(item)}
                  sx={{ minHeight: "24px", px: "6px", fontSize: "0.68rem" }}
                >
                  Restore
                </Action>
              </Box>
            ))
          )}
        </Stack>
      ) : visibleWorkspaces.length === 0 ? (
        <Box
          data-ui-navigator-empty="true"
          sx={{
            px: "10px",
            py: "14px",
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            alignItems: "flex-start",
          }}
        >
          <Text role="caption" tone="muted">
            No matches in Workspaces
          </Text>
          <Action
            variant="subtle"
            shortcut="␣␣"
            icon={<SearchOutlined sx={{ fontSize: "0.88rem" }} />}
            onClick={() => {
              onFilterOpenChange(false);
              onFilterQueryChange("");
              onOpenGlobalPicker();
            }}
          >
            Search everywhere
          </Action>
        </Box>
      ) : (
        /* WORKSPACES TREE (Heterogeneous Sessions + Drafts + Remote + DB) */
        <Box
          data-ui-workspaces-tree="true"
          onDragLeave={(e) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) {
              setDropCue(null);
              clearExpandTimer();
            }
          }}
          sx={{ display: "flex", flexDirection: "column", gap: "6px" }}
        >
          {visibleWorkspaces.map((ws) => {
            const collapsed = Boolean(collapsedIds[ws.id]) && !query;
            const rowActive = focused && ws.items.some((i) => i.id === effectiveCursorId);
            const runningCount = ws.items.filter((i) => i.running).length;
            const isWsDropTarget = dropCue?.kind === "workspace" && dropCue.workspaceId === ws.id;

            return (
              <Box
                key={ws.id}
                data-ui-workspace-group={ws.id}
                onDragOver={(e) => {
                  const types = Array.from(e.dataTransfer.types);
                  if (
                    !types.includes(DND_WORKSPACE_ITEM) &&
                    !types.includes(DND_SESSION_DRAFT) &&
                    !types.includes(DND_T2_TAB)
                  ) {
                    return;
                  }
                  e.preventDefault();
                  if (collapsed && expandTimerRef.current === null) {
                    expandTimerRef.current = globalThis.setTimeout(() => {
                      setCollapsedIds((prev) => ({ ...prev, [ws.id]: false }));
                      expandTimerRef.current = null;
                    }, 400);
                  }
                  setDropCue({
                    kind: "workspace",
                    workspaceId: ws.id,
                    label: types.includes(DND_T2_TAB)
                      ? `Detach to ${ws.name}`
                      : types.includes(DND_SESSION_DRAFT)
                        ? `Promote to ${ws.name}`
                        : `Move to ${ws.name}`,
                  });
                }}
                onDrop={(e) => handleWorkspaceDrop(e, ws.id)}
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  bgcolor: isWsDropTarget ? tokens.accent.focusFill : "transparent",
                  boxShadow: isWsDropTarget
                    ? `inset 0 0 0 1px ${tokens.accent.softBorder}`
                    : "none",
                  transition: `background-color ${UI_MOTION.instant}`,
                }}
              >
                {/* Workspace Group Header — row actions (+, focus) appear on hover or
                    while the cursor is inside this folder (FOCUS.md "Row actions"). */}
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "2px",
                    height: "32px",
                    "&:hover [data-folder-add]": { opacity: 1 },
                  }}
                >
                  {/* The whole header row is the fold target (32px, MUI dense list height). */}
                  <ButtonBase
                    onClick={() => toggleWorkspaceFold(ws.id)}
                    aria-expanded={!collapsed}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      height: "100%",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      px: "6px",
                      justifyContent: "flex-start",
                      textAlign: "left",
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      color: tokens.text.secondary,
                      "&:hover": { color: tokens.text.primary, bgcolor: tokens.surface.hover },
                    }}
                  >
                    {collapsed ? (
                      <ChevronRightOutlined sx={{ fontSize: "0.9rem", flexShrink: 0 }} />
                    ) : (
                      <ExpandMoreOutlined sx={{ fontSize: "0.9rem", flexShrink: 0 }} />
                    )}
                    <FolderOutlined
                      sx={{ fontSize: "0.85rem", color: tokens.accent.main, flexShrink: 0 }}
                    />
                    <Box
                      component="span"
                      sx={{
                        fontSize: "0.73rem",
                        fontWeight: 680,
                        color: tokens.text.primary,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {ws.name}
                    </Box>
                    <Box
                      component="span"
                      sx={{
                        fontFamily: UI_FONT_FAMILY.mono,
                        fontSize: "0.62rem",
                        color: tokens.text.muted,
                        flexShrink: 0,
                      }}
                    >
                      {String(ws.items.length)}
                    </Box>
                  </ButtonBase>

                  <Tooltip
                    title={`New session in ${ws.name}`}
                    placement="bottom"
                    disableInteractive
                  >
                    {/* Row-scoped action: visible on hover or while the cursor is in this folder. */}
                    <ButtonBase
                      data-folder-add=""
                      aria-label={`New session in ${ws.name}`}
                      onClick={() => createIn("session", ws.id)}
                      sx={{
                        width: "24px",
                        height: "24px",
                        flexShrink: 0,
                        borderRadius: `${String(UI_RADIUS.inset)}px`,
                        color: tokens.text.muted,
                        opacity: rowActive ? 1 : 0,
                        transition: "opacity 120ms",
                        "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                        "&:focus-visible": { opacity: 1 },
                      }}
                    >
                      <AddRounded sx={{ fontSize: "0.95rem" }} />
                    </ButtonBase>
                  </Tooltip>
                  {isWsDropTarget && dropCue?.kind === "workspace" ? (
                    <StatusBadge label={dropCue.label} tone="accent" size="xs" />
                  ) : collapsed && runningCount > 0 ? (
                    <MicroBadge
                      id="live"
                      label="Running sessions"
                      count={runningCount}
                      tone="accent"
                      icon={<LoadingMark tone="accent" size={10} />}
                    />
                  ) : (
                    <Tooltip
                      title={
                        focusWorkspaceId === ws.id ? "Show all workspaces" : `Show only ${ws.name}`
                      }
                      placement="bottom"
                      disableInteractive
                    >
                      {/* Same control and glyphs as pane Zoom: enter ⛶ / exit ⛶ (FOCUS.md). */}
                      <ButtonBase
                        aria-label={
                          focusWorkspaceId === ws.id
                            ? "Show all workspaces"
                            : `Focus ${ws.name} only`
                        }
                        aria-pressed={focusWorkspaceId === ws.id}
                        onClick={() =>
                          setFocusWorkspaceId((prev) => (prev === ws.id ? null : ws.id))
                        }
                        data-folder-add=""
                        sx={{
                          width: "24px",
                          height: "24px",
                          flexShrink: 0,
                          borderRadius: `${String(UI_RADIUS.inset)}px`,
                          // Row actions are hidden until hover/cursor and drawn ghost; the
                          // one focused folder keeps its exit glyph visible and tinted.
                          opacity: focusWorkspaceId === ws.id || rowActive ? 1 : 0,
                          bgcolor:
                            focusWorkspaceId === ws.id ? tokens.accent.softBg : "transparent",
                          color:
                            focusWorkspaceId === ws.id ? tokens.accent.main : tokens.text.muted,
                          transition: "opacity 120ms",
                          "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                          "&:focus-visible": { opacity: 1 },
                        }}
                      >
                        {focusWorkspaceId === ws.id ? (
                          <FullscreenExitOutlined sx={{ fontSize: "0.9rem" }} />
                        ) : (
                          <FullscreenOutlined sx={{ fontSize: "0.9rem" }} />
                        )}
                      </ButtonBase>
                    </Tooltip>
                  )}
                </Box>

                {/* Mixed Workspace Items (Session · Draft · Remote · DB) */}
                {!collapsed ? (
                  <Box sx={{ display: "flex", flexDirection: "column", gap: "1px" }}>
                    {ws.items.map((item) => {
                      const isSelected = item.id === activeItemId;
                      const isCursor = focused && item.id === effectiveCursorId;
                      const showBefore = dropCue?.kind === "before" && dropCue.itemId === item.id;
                      const showAfter = dropCue?.kind === "after" && dropCue.itemId === item.id;
                      const showCopy =
                        dropCue?.kind === "copy-to-session" && dropCue.itemId === item.id;

                      // FOCUS.md "Visual hierarchy": state is fill only — the open item
                      // is an accent tint, the Vim cursor a neutral raised fill, both a
                      // deeper tint. No outlines, rails or edge stripes on rows.
                      const rowBg = showCopy
                        ? tokens.tones.warning.bg
                        : isSelected && isCursor
                          ? `color-mix(in srgb, ${tokens.accent.main} ${tokens.mode === "dark" ? 22 : 16}%, ${tokens.surface.subtle})`
                          : isSelected
                            ? tokens.accent.softBg
                            : isCursor
                              ? tokens.surface.selected
                              : "transparent";
                      const rowShadow = showCopy
                        ? `inset 0 0 0 1px ${tokens.tones.warning.border}`
                        : "none";
                      const attention =
                        item.badges?.some((b) => b.tone === "warning" || b.tone === "error") ??
                        false;
                      const workers =
                        item.attachedChildren?.filter((c) => c.relation === "spawned").length ?? 0;
                      const forks =
                        item.attachedChildren?.filter((c) => c.relation === "forked").length ?? 0;

                      return (
                        <Box
                          key={item.id}
                          data-ui-workspace-item={item.id}
                          data-ui-item-kind={item.kind}
                          data-ui-selected={isSelected ? "true" : undefined}
                          data-ui-cursor={isCursor ? "true" : undefined}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData(
                              DND_WORKSPACE_ITEM,
                              JSON.stringify({ workspaceId: ws.id, itemId: item.id }),
                            );
                            e.dataTransfer.effectAllowed = "copyMove";
                            draggingMetaRef.current = { workspaceId: ws.id, item };
                            setDraggingMeta({ workspaceId: ws.id, item });
                          }}
                          onDragEnd={() => {
                            draggingMetaRef.current = null;
                            setDraggingMeta(null);
                            setDropCue(null);
                            clearExpandTimer();
                          }}
                          onDragOver={(e) => handleItemDragOver(e, ws.id, item)}
                          onDrop={(e) => handleItemDrop(e, ws.id, item)}
                          sx={{
                            position: "relative",
                            borderRadius: `${String(UI_RADIUS.inset)}px`,
                            bgcolor: rowBg,
                            boxShadow: rowShadow,
                            "&::before": showBefore
                              ? {
                                  content: '""',
                                  position: "absolute",
                                  top: 0,
                                  left: "6px",
                                  right: "6px",
                                  height: "2px",
                                  bgcolor: tokens.accent.main,
                                  borderRadius: "2px",
                                }
                              : undefined,
                            "&::after": showAfter
                              ? {
                                  content: '""',
                                  position: "absolute",
                                  bottom: 0,
                                  left: "6px",
                                  right: "6px",
                                  height: "2px",
                                  bgcolor: tokens.accent.main,
                                  borderRadius: "2px",
                                }
                              : undefined,
                            "&:hover": {
                              bgcolor: showCopy
                                ? tokens.tones.warning.bg
                                : isSelected || isCursor
                                  ? undefined
                                  : tokens.surface.hover,
                            },
                          }}
                        >
                          <ButtonBase
                            onClick={() => onSelectItem(item, ws.id)}
                            sx={{
                              width: "100%",
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              px: "6px",
                              py: "5px",
                              textAlign: "left",
                              borderRadius: "inherit",
                              cursor: "default",
                              "&:active": { cursor: "grabbing" },
                            }}
                          >
                            <Box
                              component="span"
                              sx={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                width: "15px",
                                flexShrink: 0,
                                color: attention
                                  ? tokens.tones.warning.fg
                                  : isSelected
                                    ? tokens.accent.main
                                    : tokens.text.muted,
                              }}
                            >
                              {itemKindGlyph(item.kind, item.running, item.tone)}
                            </Box>
                            <Box
                              sx={{ flex: 1, minWidth: 0 }}
                              title={`${item.title} — ${item.subtitle}`}
                            >
                              {/* Line 1: title, then meta in quiet small type on the same line.
                                  Meta yields first (shrinks/truncates) so the title stays readable. */}
                              <Box
                                sx={{
                                  display: "flex",
                                  alignItems: "baseline",
                                  gap: "6px",
                                  minWidth: 0,
                                }}
                              >
                                <Text
                                  role="caption"
                                  weight={isSelected ? 660 : isCursor ? 580 : 520}
                                  as="div"
                                  truncate
                                  sx={{ flex: "0 1 auto", minWidth: "40%" }}
                                >
                                  {item.title}
                                </Text>
                                <Text
                                  role="micro"
                                  tone="muted"
                                  truncate
                                  sx={{ flex: "1 1 0", minWidth: 0, textAlign: "right" }}
                                >
                                  {item.subtitle}
                                </Text>
                              </Box>
                              {/* Line 2 (only when there are facts): glyph badges, no words
                                  (FOCUS.md "Row badges"); quiet rows stay one line. */}
                              {item.badges && item.badges.length > 0 ? (
                                <Box sx={{ mt: "3px" }}>
                                  <MicroBadgeLine
                                    max={8}
                                    badges={item.badges.map((b) => ({
                                      ...b,
                                      icon: b.icon ? ROW_BADGE_ICON[b.icon] : undefined,
                                    }))}
                                  />
                                </Box>
                              ) : null}
                            </Box>
                            {isCursor && !isSelected ? (
                              <Keycap keys="↵" size="xs" state="active" />
                            ) : null}
                            {showCopy && dropCue?.kind === "copy-to-session" ? (
                              <StatusBadge label={dropCue.label} tone="warning" size="xs" />
                            ) : item.attachedChildren && item.attachedChildren.length > 0 ? (
                              <Box
                                component="span"
                                role="button"
                                tabIndex={0}
                                data-ui-attached-toggle={item.id}
                                aria-label={`${String(workers)} workers, ${String(forks)} forks`}
                                aria-expanded={Boolean(expandedParents[item.id])}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedParents((prev) => ({
                                    ...prev,
                                    [item.id]: !prev[item.id],
                                  }));
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setExpandedParents((prev) => ({
                                      ...prev,
                                      [item.id]: !prev[item.id],
                                    }));
                                  }
                                }}
                                sx={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "3px",
                                  px: "3px",
                                  height: "18px",
                                  borderRadius: `${String(UI_RADIUS.tail)}px`,
                                  color: tokens.text.muted,
                                  flexShrink: 0,
                                  "& svg": { fontSize: "0.9rem" },
                                  "&:hover": {
                                    color: tokens.text.primary,
                                    bgcolor: tokens.surface.hover,
                                  },
                                }}
                              >
                                {expandedParents[item.id] ? (
                                  <ExpandLessOutlined />
                                ) : (
                                  <ExpandMoreOutlined />
                                )}
                              </Box>
                            ) : null}
                          </ButtonBase>

                          {/* Collapsible Attached Children (Spawned Workers & Forks — folded by default!) */}
                          {item.attachedChildren &&
                          item.attachedChildren.length > 0 &&
                          expandedParents[item.id] ? (
                            <Box
                              data-ui-attached-children={item.id}
                              sx={{
                                pl: "18px",
                                pr: "4px",
                                pb: "4px",
                                display: "flex",
                                flexDirection: "column",
                                gap: "2px",
                              }}
                            >
                              {item.attachedChildren.map((child) => (
                                <Box
                                  key={child.id}
                                  data-ui-attached-child={child.id}
                                  sx={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    pl: "6px",
                                    pr: "4px",
                                    py: "3px",
                                    borderRadius: `${String(UI_RADIUS.tail)}px`,
                                    "&:hover": { bgcolor: tokens.surface.hover },
                                  }}
                                >
                                  <ButtonBase
                                    onClick={() => onSelectAttachedChild?.(child)}
                                    sx={{
                                      flex: 1,
                                      minWidth: 0,
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "5px",
                                      justifyContent: "flex-start",
                                      textAlign: "left",
                                    }}
                                  >
                                    {child.relation === "forked" ? (
                                      <CallSplitOutlined
                                        sx={{
                                          fontSize: "0.76rem",
                                          color: tokens.tones.warning.fg,
                                          flexShrink: 0,
                                        }}
                                      />
                                    ) : child.running ? (
                                      <LoadingMark tone="info" size={10} />
                                    ) : (
                                      <SubdirectoryArrowRightOutlined
                                        sx={{
                                          fontSize: "0.76rem",
                                          color: tokens.text.muted,
                                          flexShrink: 0,
                                        }}
                                      />
                                    )}
                                    <Text
                                      role="micro"
                                      weight={600}
                                      truncate
                                      sx={{ flex: 1, color: tokens.text.secondary }}
                                    >
                                      {child.title}
                                    </Text>
                                    {child.tone === "warning" ? (
                                      <Text
                                        role="micro"
                                        weight={620}
                                        sx={{ color: tokens.tones.warning.fg, flexShrink: 0 }}
                                      >
                                        {child.badge}
                                      </Text>
                                    ) : null}
                                  </ButtonBase>
                                  {onDetachChildToWorkspace ? (
                                    <ButtonBase
                                      data-ui-sidebar-detach={child.id}
                                      aria-label={`Detach ${child.title} to standalone Session`}
                                      title="Detach to top-level Workspace Session"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onDetachChildToWorkspace(child.id, ws.id);
                                      }}
                                      sx={{
                                        width: "18px",
                                        height: "18px",
                                        borderRadius: `${String(UI_RADIUS.tail)}px`,
                                        color: tokens.text.muted,
                                        flexShrink: 0,
                                        "&:hover": {
                                          color: tokens.accent.main,
                                          bgcolor: tokens.accent.softBg,
                                        },
                                      }}
                                    >
                                      <OpenInNewOutlined sx={{ fontSize: "0.72rem" }} />
                                    </ButtonBase>
                                  ) : null}
                                </Box>
                              ))}
                            </Box>
                          ) : null}
                        </Box>
                      );
                    })}
                  </Box>
                ) : null}
              </Box>
            );
          })}
        </Box>
      )}
    </Navigator>
  );
}
