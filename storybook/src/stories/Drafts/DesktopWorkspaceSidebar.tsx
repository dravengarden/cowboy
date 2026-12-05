import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  ArrowBackOutlined,
  CallSplitOutlined,
  ChevronRightOutlined,
  DeleteOutlineOutlined,
  DescriptionOutlined,
  DragIndicatorOutlined,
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

function itemKindGlyph(kind: WorkspaceItemKind, running?: boolean, tone?: WorkspaceItem["tone"]): React.JSX.Element {
  if (kind === "session") {
    return running ? <LoadingMark tone="accent" size={12} /> : <StatusDot tone={tone ?? "neutral"} size={7} />;
  }
  if (kind === "draft") return <DescriptionOutlined sx={{ fontSize: "0.9rem" }} />;
  if (kind === "remote") return <LanguageOutlined sx={{ fontSize: "0.9rem" }} />;
  return <StorageOutlined sx={{ fontSize: "0.9rem" }} />;
}

export interface DesktopWorkspaceSidebarProps {
  focused: boolean;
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
  onDetachChildToWorkspace?: ((childId: PromptTarget, targetWorkspaceId: string) => void) | undefined;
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
}: DesktopWorkspaceSidebarProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [utilityMode, setUtilityMode] = useState<"workspaces" | "automations" | "trash">("workspaces");
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const effectiveCursorId = cursorItemId ?? activeItemId;

  useEffect(() => {
    if (!focused) return;
    const el = document.querySelector<HTMLElement>('[data-ui-workspace-item][data-ui-cursor="true"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [effectiveCursorId, focused]);
  const [focusWorkspaceId, setFocusWorkspaceId] = useState<string | null>(null);
  const [dropCue, setDropCue] = useState<DropCue>(null);
  const [draggingMeta, setDraggingMeta] = useState<{ workspaceId: string; item: WorkspaceItem } | null>(null);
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
    if (t2TabRaw && (t2TabRaw === "worker-m1" || t2TabRaw === "worker-m2a" || t2TabRaw === "fork1")) {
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
    if (!types.includes(DND_WORKSPACE_ITEM) && !types.includes(DND_SESSION_DRAFT) && !types.includes(DND_T2_TAB)) return;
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
    if (t2TabRaw && (t2TabRaw === "worker-m1" || t2TabRaw === "worker-m2a" || t2TabRaw === "fork1")) {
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
        onMoveOrReorderItem(parsed.workspaceId, parsed.itemId, targetWorkspaceId, targetItem.id, pos);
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
        utilityMode !== "workspaces" ? (
          <ButtonBase
            data-ui-utility-back="true"
            onClick={() => setUtilityMode("workspaces")}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: "3px",
              height: "22px",
              px: "6px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              color: tokens.accent.main,
              fontSize: "0.68rem",
              fontWeight: 620,
              "&:hover": { bgcolor: tokens.accent.softBg },
            }}
          >
            <ArrowBackOutlined sx={{ fontSize: "0.82rem" }} />
            <span>Back</span>
          </ButtonBase>
        ) : focusWorkspaceId ? (
          <ButtonBase
            onClick={() => setFocusWorkspaceId(null)}
            sx={{
              height: "22px",
              px: "6px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.accent.softBg,
              color: tokens.accent.main,
              fontSize: "0.66rem",
              fontWeight: 640,
            }}
          >
            All
          </ButtonBase>
        ) : undefined
      }
      footer={
        /* Bottom Fixed Workspace Utility Bar: Automations · Trash (global Settings lives on always-visible TopBar) */
        <Box
          data-ui-sidebar-utility-bar="true"
          sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px", minWidth: 0 }}
        >
          <ButtonBase
            data-ui-utility-btn="automations"
            aria-pressed={utilityMode === "automations"}
            onClick={() => setUtilityMode((m) => (m === "automations" ? "workspaces" : "automations"))}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "5px",
              height: "24px",
              px: "6px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: utilityMode === "automations" ? tokens.accent.softBg : "transparent",
              border: `1px solid ${utilityMode === "automations" ? tokens.accent.softBorder : "transparent"}`,
              color: utilityMode === "automations" ? tokens.accent.main : tokens.text.secondary,
              fontSize: "0.7rem",
              fontWeight: utilityMode === "automations" ? 650 : 540,
              "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
            }}
          >
            <ScheduleOutlined sx={{ fontSize: "0.86rem" }} />
            <span>Auto</span>
            <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: "0.62rem", opacity: 0.78 }}>
              {String(automations.length)}
            </Box>
          </ButtonBase>

          <ButtonBase
            data-ui-utility-btn="trash"
            aria-pressed={utilityMode === "trash"}
            onClick={() => setUtilityMode((m) => (m === "trash" ? "workspaces" : "trash"))}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "5px",
              height: "24px",
              px: "6px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: utilityMode === "trash" ? tokens.tones.warning.bg : "transparent",
              border: `1px solid ${utilityMode === "trash" ? tokens.tones.warning.border : "transparent"}`,
              color: utilityMode === "trash" ? tokens.tones.warning.fg : tokens.text.secondary,
              fontSize: "0.7rem",
              fontWeight: utilityMode === "trash" ? 650 : 540,
              "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
            }}
          >
            <DeleteOutlineOutlined sx={{ fontSize: "0.86rem" }} />
            <span>Trash</span>
            <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: "0.62rem", opacity: 0.78 }}>
              {String(trashItems.length)}
            </Box>
          </ButtonBase>
        </Box>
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
                <Text role="caption" weight={630} as="div" truncate>{rule.title}</Text>
                <Text role="micro" tone="muted" truncate>{`${rule.workspaceName} · ${rule.schedule}`}</Text>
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
            <Text role="caption" tone="muted" sx={{ px: "6px", py: "10px" }}>Trash is empty.</Text>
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
                  <Text role="caption" weight={620} as="div" truncate>{item.title}</Text>
                  <Text role="micro" tone="muted" truncate>{`From ${item.originalWorkspaceName} · ${item.meta}`}</Text>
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
        <Box data-ui-navigator-empty="true" sx={{ px: "10px", py: "14px", display: "flex", flexDirection: "column", gap: "8px", alignItems: "flex-start" }}>
          <Text role="caption" tone="muted">No matches in Workspaces</Text>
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
                  boxShadow: isWsDropTarget ? `inset 0 0 0 1px ${tokens.accent.softBorder}` : "none",
                  transition: `background-color ${UI_MOTION.instant}`,
                }}
              >
                {/* Workspace Group Header */}
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "4px",
                    px: "6px",
                    height: "26px",
                  }}
                >
                  <ButtonBase
                    onClick={() => toggleWorkspaceFold(ws.id)}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      justifyContent: "flex-start",
                      textAlign: "left",
                      color: tokens.text.secondary,
                      "&:hover": { color: tokens.text.primary },
                    }}
                  >
                    {collapsed ? (
                      <ChevronRightOutlined sx={{ fontSize: "0.9rem", flexShrink: 0 }} />
                    ) : (
                      <ExpandMoreOutlined sx={{ fontSize: "0.9rem", flexShrink: 0 }} />
                    )}
                    <FolderOutlined sx={{ fontSize: "0.85rem", color: tokens.accent.main, flexShrink: 0 }} />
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

                  {isWsDropTarget && dropCue?.kind === "workspace" ? (
                    <StatusBadge label={dropCue.label} tone="accent" size="xs" />
                  ) : collapsed && runningCount > 0 ? (
                    <StatusBadge label={`${String(runningCount)} live`} tone="accent" dot size="xs" />
                  ) : (
                    <ButtonBase
                      title={`Focus ${ws.name} only`}
                      onClick={() => setFocusWorkspaceId((prev) => (prev === ws.id ? null : ws.id))}
                      sx={{
                        px: "4px",
                        height: "18px",
                        borderRadius: `${String(UI_RADIUS.tail)}px`,
                        fontSize: "0.62rem",
                        color: tokens.text.muted,
                        "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                      }}
                    >
                      {focusWorkspaceId === ws.id ? "All" : "Focus"}
                    </ButtonBase>
                  )}
                </Box>

                {/* Mixed Workspace Items (Session · Draft · Remote · DB) */}
                {!collapsed ? (
                  <Box sx={{ display: "flex", flexDirection: "column", gap: "1px", pl: "6px" }}>
                    {ws.items.map((item) => {
                      const isSelected = item.id === activeItemId;
                      const isCursor = focused && item.id === effectiveCursorId;
                      const showBefore = dropCue?.kind === "before" && dropCue.itemId === item.id;
                      const showAfter = dropCue?.kind === "after" && dropCue.itemId === item.id;
                      const showCopy = dropCue?.kind === "copy-to-session" && dropCue.itemId === item.id;

                      const rowBg = showCopy
                        ? tokens.tones.warning.bg
                        : isSelected && isCursor
                          ? tokens.mode === "dark"
                            ? `color-mix(in srgb, ${tokens.accent.main} 16%, ${tokens.surface.elevated})`
                            : `color-mix(in srgb, ${tokens.accent.main} 12%, ${tokens.surface.elevated})`
                          : isSelected
                            ? tokens.accent.softBg
                            : isCursor
                              ? tokens.accent.focusFill
                              : "transparent";

                      // Selection = accent capsule (tint + full hairline ring); the Vim
                      // cursor = neutral ring. No edge stripes (design language).
                      const rowShadow = showCopy
                        ? `inset 0 0 0 1px ${tokens.tones.warning.border}`
                        : isCursor
                          ? isSelected
                            ? `inset 0 0 0 1px ${tokens.accent.main}`
                            : `inset 0 0 0 1px ${tokens.border.focusItem}`
                          : isSelected
                            ? `inset 0 0 0 1px ${tokens.accent.softBorder}`
                            : "none";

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
                            "&:hover [data-dnd-grip]": { opacity: 0.7 },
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
                            }}
                          >
                            <DragIndicatorOutlined
                              data-dnd-grip=""
                              sx={{
                                fontSize: "0.78rem",
                                color: isCursor ? tokens.accent.main : tokens.text.muted,
                                opacity: isCursor ? 0.9 : 0.2,
                                flexShrink: 0,
                              }}
                            />
                            <Box
                              component="span"
                              sx={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                width: "15px",
                                flexShrink: 0,
                                color: isSelected || isCursor ? tokens.accent.main : tokens.text.muted,
                              }}
                            >
                              {itemKindGlyph(item.kind, item.running, item.tone)}
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Text role="caption" weight={isSelected ? 660 : isCursor ? 580 : 520} as="div" truncate>
                                {item.title}
                              </Text>
                              <Text role="micro" tone="muted" truncate>
                                {item.subtitle}
                              </Text>
                            </Box>
                            {isCursor && !isSelected ? (
                              <Box
                                component="span"
                                data-ui-cursor-hint="true"
                                sx={{
                                  px: "4px",
                                  height: "16px",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  borderRadius: `${String(UI_RADIUS.tail)}px`,
                                  bgcolor: tokens.surface.elevated,
                                  border: `1px solid ${tokens.accent.softBorder}`,
                                  color: tokens.accent.main,
                                  fontFamily: UI_FONT_FAMILY.mono,
                                  fontSize: "0.6rem",
                                  fontWeight: 700,
                                  flexShrink: 0,
                                }}
                              >
                                ↵
                              </Box>
                            ) : null}
                            {showCopy && dropCue?.kind === "copy-to-session" ? (
                              <StatusBadge label={dropCue.label} tone="warning" size="xs" />
                            ) : item.attachedChildren && item.attachedChildren.length > 0 ? (
                              <Box
                                component="span"
                                role="button"
                                tabIndex={0}
                                data-ui-attached-toggle={item.id}
                                aria-expanded={Boolean(expandedParents[item.id])}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedParents((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setExpandedParents((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                                  }
                                }}
                                sx={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "2px",
                                  px: "5px",
                                  height: "17px",
                                  borderRadius: `${String(UI_RADIUS.tail)}px`,
                                  bgcolor: tokens.accent.softBg,
                                  border: `1px solid ${tokens.accent.softBorder}`,
                                  color: tokens.accent.main,
                                  fontFamily: UI_FONT_FAMILY.mono,
                                  fontSize: "0.6rem",
                                  fontWeight: 680,
                                  flexShrink: 0,
                                  "&:hover": { filter: "brightness(1.1)" },
                                }}
                              >
                                <span>{item.badge ?? `${String(item.attachedChildren.length)} linked`}</span>
                                {expandedParents[item.id] ? (
                                  <ExpandMoreOutlined sx={{ fontSize: "0.78rem" }} />
                                ) : (
                                  <ChevronRightOutlined sx={{ fontSize: "0.78rem" }} />
                                )}
                              </Box>
                            ) : item.badge ? (
                              <StatusBadge label={item.badge} tone={item.tone} size="xs" />
                            ) : null}
                          </ButtonBase>

                          {/* Collapsible Attached Children (Spawned Workers & Forks — folded by default!) */}
                          {item.attachedChildren && item.attachedChildren.length > 0 && expandedParents[item.id] ? (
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
                                    borderLeft: `1px solid ${tokens.border.subtle}`,
                                    borderRadius: `0 ${String(UI_RADIUS.tail)}px ${String(UI_RADIUS.tail)}px 0`,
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
                                      <CallSplitOutlined sx={{ fontSize: "0.76rem", color: tokens.tones.warning.fg, flexShrink: 0 }} />
                                    ) : child.running ? (
                                      <LoadingMark tone="info" size={10} />
                                    ) : (
                                      <SubdirectoryArrowRightOutlined sx={{ fontSize: "0.76rem", color: tokens.text.muted, flexShrink: 0 }} />
                                    )}
                                    <Text role="micro" weight={600} truncate sx={{ flex: 1, color: tokens.text.secondary }}>
                                      {child.title}
                                    </Text>
                                    <StatusBadge label={child.badge} tone={child.tone} size="xs" />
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
                                        "&:hover": { color: tokens.accent.main, bgcolor: tokens.accent.softBg },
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
