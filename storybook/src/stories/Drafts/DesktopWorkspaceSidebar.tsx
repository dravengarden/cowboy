import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase, Tooltip } from "@mui/material";
import {
  AddRounded,
  ArticleOutlined,
  AutoAwesomeOutlined,
  CallSplitOutlined,
  CloudOffOutlined,
  CreateNewFolderOutlined,
  DataUsageOutlined,
  DeleteForeverOutlined,
  DeleteOutlineOutlined,
  DescriptionOutlined,
  DriveFileMoveOutlined,
  EditNoteOutlined,
  ExpandLessOutlined,
  ExpandMoreOutlined,
  FolderOutlined,
  FolderSpecialOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  HelpOutlineOutlined,
  HourglassTopOutlined,
  KeyboardOutlined,
  LanguageOutlined,
  LockOpenOutlined,
  OpenInNewOutlined,
  PanToolOutlined,
  PauseCircleOutlineOutlined,
  PauseOutlined,
  RestoreFromTrashOutlined,
  ScheduleOutlined,
  SearchOutlined,
  SensorsOutlined,
  SettingsOutlined,
  StickyNote2Outlined,
  StorageOutlined,
  SubdirectoryArrowRightOutlined,
  UpgradeOutlined,
} from "@mui/icons-material";
import {
  Action,
  ChoiceMenu,
  Keycap,
  LoadingMark,
  MicroBadge,
  MicroBadgeLine,
  MICRO_BADGE_MAX,
  Navigator,
  StatusBadge,
  StatusDot,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  ChromeAction,
  ChromeGroup,
  UI_WEIGHT,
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
import type { FolderParents, SidebarRow } from "./desktopSidebarModel";
import { PickBanner, PickLabel } from "./DesktopMovePick";
import type { CreateKind } from "./DesktopCreateSession";

export const DND_WORKSPACE_ITEM = "application/x-cowboy-workspace-item";
export const DND_SESSION_DRAFT = "application/x-cowboy-session-draft";
export const DND_T2_TAB = "application/x-cowboy-t2-tab";

/** Unordered create targets get mnemonic keys: `␣NS`, `␣ND`, `␣NF`, `␣NB`. */
const CREATE_OPTIONS = [
  {
    id: "session",
    title: "Session",
    key: "S",
    detail: "New agent session",
    icon: <AutoAwesomeOutlined sx={{ fontSize: uiSize(15) }} />,
  },
  {
    id: "draft",
    title: "Draft",
    key: "D",
    detail: "Document, no agent",
    icon: <DescriptionOutlined sx={{ fontSize: uiSize(15) }} />,
  },
  {
    id: "folder",
    title: "Folder",
    key: "F",
    detail: "Group sessions and drafts",
    icon: <CreateNewFolderOutlined sx={{ fontSize: uiSize(15) }} />,
  },
  {
    id: "browser",
    title: "Remote browser",
    key: "B",
    detail: "Isolated browser on a machine",
    icon: <LanguageOutlined sx={{ fontSize: uiSize(15) }} />,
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

const INDENT = 12;

/** One leading glyph per row (L48): attention and offline outrank running and status. */
function leadingGlyph(
  item: WorkspaceItem,
  tokens: ReturnType<typeof useUiTokens>,
): React.JSX.Element {
  const offline = item.badges?.some((b) => b.icon === "offline");
  const attention = item.badges?.some((b) => b.tone === "warning");
  const kind: WorkspaceItemKind = item.kind;
  if (kind === "session") {
    if (offline)
      return <CloudOffOutlined sx={{ fontSize: uiSize(12.5), color: tokens.tones.error.fg }} />;
    if (attention) return <StatusDot tone="warning" size={7} />;
    if (item.running) return <LoadingMark tone="accent" size={12} />;
    return <StatusDot tone={item.tone ?? "neutral"} size={7} />;
  }
  const sx = { fontSize: uiSize(13.5) };
  if (kind === "draft") return <EditNoteOutlined sx={sx} />;
  if (kind === "doc") return <ArticleOutlined sx={sx} />;
  if (kind === "remote") return <LanguageOutlined sx={sx} />;
  return <StorageOutlined sx={sx} />;
}

/**
 * A row action. While the row holds the cursor it is a standard chrome chip
 * (icon + inline keycap, joined with its siblings in a `ChromeGroup`, L62/L63);
 * otherwise a glyph-only ghost for the pointer. Never a corner key badge.
 */
function GhostAction({
  label,
  keyHint,
  showKey,
  visible,
  active,
  onClick,
  children,
}: {
  label: string;
  keyHint: string;
  showKey: boolean;
  visible: boolean;
  active?: boolean | undefined;
  onClick: () => void;
  children: React.ReactElement;
}): React.JSX.Element | null {
  const tokens = useUiTokens();
  if (showKey) {
    return (
      <ChromeAction
        label={label}
        icon={React.cloneElement(children as React.ReactElement<{ fontSize?: string }>, {
          fontSize: "inherit",
        })}
        shortcut={keyHint}
        active={active}
        onClick={onClick}
      />
    );
  }
  // Hidden ghosts stay in the DOM and appear on row hover (L40/L41, L-14):
  // the row's `&:hover [data-folder-action]` rule reveals them.
  const hidden = !visible && !active;
  return (
    <Tooltip title={`${label} (${keyHint})`} placement="bottom" disableInteractive>
      <ButtonBase
        aria-label={`${label} (${keyHint})`}
        data-folder-action={keyHint}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        sx={{
          width: uiSize(24),
          height: uiSize(24),
          flexShrink: 0,
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          color: active ? tokens.accent.main : tokens.text.muted,
          bgcolor: active ? tokens.accent.softBg : "transparent",
          display: hidden ? "none" : "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
          "& svg": { fontSize: uiSize(13.5) },
        }}
      >
        {children}
      </ButtonBase>
    </Tooltip>
  );
}

export type SidebarView = "workspaces" | "automations" | "trash";

export interface SidebarPickView {
  mode: "move" | "jump" | "mark";
  typed: string;
  /** Row or folder id → label. */
  labels: ReadonlyMap<string, string>;
  movingId?: string | undefined;
  subjectTitle?: string | undefined;
  topLevelLabel?: string | undefined;
  gapCount: number;
}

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

  // ── Flow state from `useDesktopSidebarFlows` ──
  /** The flat displayed rows (folds, filter and pick modes applied). */
  rows?: readonly SidebarRow[] | undefined;
  /** Folders with title overrides and extra row facts applied. */
  folders?: readonly WorkspaceGroup[] | undefined;
  folderParents?: FolderParents | undefined;
  collapsedIds?: Readonly<Record<string, boolean>> | undefined;
  onToggleFold?: ((id: string) => void) | undefined;
  focusFolderId?: string | null | undefined;
  onFocusFolder?: ((id: string | null) => void) | undefined;
  pick?: SidebarPickView | undefined;
  renaming?:
    | {
        id: string;
        value: string;
        onChange: (v: string) => void;
        onCommit: () => void;
        onCancel: () => void;
      }
    | undefined;
  revealId?: string | null | undefined;
  trashCursor?: number | undefined;
  onTrashCursor?: ((i: number) => void) | undefined;
  automationsCursor?: number | undefined;
  onAutomationsCursor?: ((i: number) => void) | undefined;
  onSelectFolder?: ((id: string) => void) | undefined;
  onPickTarget?: ((ref: string) => void) | undefined;
  onCreateIn?: ((kind: CreateKind, folderId?: string) => void) | undefined;
  onOpenFolderDefaults?: ((folderId: string) => void) | undefined;
  onRename?: ((id: string) => void) | undefined;
  onMove?: ((id: string) => void) | undefined;
  onTrash?: ((id: string) => void) | undefined;
  onPurgeTrashItem?: ((item: TrashItemFixture) => void) | undefined;
  folderBindings?: Readonly<Record<string, string | undefined>> | undefined;
}

/**
 * Workspace sidebar (FOCUS.md "Visual hierarchy", L31/L37/L40/L48/L51):
 * nested folders and their Sessions, Drafts, browsers and databases in one
 * tree. The Vim cursor can rest on folder rows too; their ghost actions then
 * show their keys. Pick modes (`␣␣` jump, `'` mark, `M` move) letter the rows.
 */
export function DesktopWorkspaceSidebar(props: DesktopWorkspaceSidebarProps): React.JSX.Element {
  const {
    focused,
    view,
    onViewChange,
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
    pick,
    renaming,
    revealId,
  } = props;
  const tokens = useUiTokens();
  const folders = props.folders ?? workspaces;
  const parents = props.folderParents ?? {};
  const collapsed = props.collapsedIds ?? {};
  const rows: readonly SidebarRow[] =
    props.rows ??
    folders.flatMap((f): SidebarRow[] => [
      { kind: "folder", id: f.id, node: { folder: f, depth: 0, parentId: undefined } },
      ...f.items.map(
        (item): SidebarRow => ({ kind: "item", id: item.id, item, folderId: f.id, depth: 1 }),
      ),
    ]);
  const effectiveCursorId = cursorItemId ?? activeItemId;
  const cursorRow = rows.find((r) => r.id === effectiveCursorId);
  const createTargetId = cursorRow
    ? cursorRow.kind === "folder"
      ? cursorRow.id
      : cursorRow.folderId
    : folders[0]?.id;
  const createTargetName = folders.find((f) => f.id === createTargetId)?.name ?? "workspace";
  const focusFolderId = props.focusFolderId ?? null;
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const [dropCue, setDropCue] = useState<
    | { kind: "folder"; folderId: string; label: string }
    | { kind: "before" | "after"; itemId: string }
    | { kind: "copy"; itemId: string; label: string }
    | null
  >(null);
  const dragging = useRef<{ folderId: string; item: WorkspaceItem } | null>(null);
  const renameRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!focused && !pick) return;
    const el = document.querySelector<HTMLElement>(
      '[data-ui-sidebar-pane] [data-ui-cursor="true"]',
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [effectiveCursorId, focused, pick]);
  useEffect(() => {
    if (renaming) requestAnimationFrame(() => renameRef.current?.select());
  }, [renaming?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const folderPathName = (id: string) => {
    const names: string[] = [];
    let cur: string | undefined = id;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      names.unshift(folders.find((f) => f.id === cur)?.name ?? cur);
      cur = parents[cur];
    }
    return names.join(" › ");
  };

  const dropOnFolder = (e: React.DragEvent, folderId: string) => {
    e.preventDefault();
    setDropCue(null);
    const t2 = e.dataTransfer.getData(DND_T2_TAB);
    if (t2 === "worker-m1" || t2 === "worker-m2a" || t2 === "fork1") {
      onDetachChildToWorkspace?.(t2, folderId);
      return;
    }
    const sd = e.dataTransfer.getData(DND_SESSION_DRAFT);
    if (sd) {
      try {
        const parsed = JSON.parse(sd) as { id: string; text: string };
        onPromoteSessionDraftToWorkspace(parsed.id, parsed.text, folderId);
      } catch {
        // malformed payload
      }
      return;
    }
    const raw = e.dataTransfer.getData(DND_WORKSPACE_ITEM);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { workspaceId: string; itemId: string };
        onMoveOrReorderItem(parsed.workspaceId, parsed.itemId, folderId, null, "append");
      } catch {
        // malformed payload
      }
    }
    dragging.current = null;
  };

  const dropOnItem = (e: React.DragEvent, folderId: string, target: WorkspaceItem) => {
    e.preventDefault();
    e.stopPropagation();
    const cue = dropCue;
    setDropCue(null);
    const raw = e.dataTransfer.getData(DND_WORKSPACE_ITEM);
    if (!raw) return dropOnFolder(e, folderId);
    try {
      const parsed = JSON.parse(raw) as { workspaceId: string; itemId: string };
      if (parsed.itemId === target.id) return;
      const src = dragging.current?.item;
      if (cue?.kind === "copy" && src)
        onCopyDraftToSession(parsed.workspaceId, src, target, e.altKey);
      else
        onMoveOrReorderItem(
          parsed.workspaceId,
          parsed.itemId,
          folderId,
          target.id,
          cue?.kind === "after" ? "after" : "before",
        );
    } catch {
      // malformed payload
    }
    dragging.current = null;
  };

  const dragOverItem = (e: React.DragEvent, target: WorkspaceItem) => {
    const types = Array.from(e.dataTransfer.types);
    if (!types.includes(DND_WORKSPACE_ITEM)) return;
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = (e.clientY - r.top) / Math.max(1, r.height);
    const src = dragging.current?.item;
    if (
      src?.kind === "draft" &&
      target.kind === "session" &&
      src.id !== target.id &&
      ratio >= 0.25 &&
      ratio <= 0.75
    ) {
      setDropCue({
        kind: "copy",
        itemId: target.id,
        label: e.altKey ? "Move to Session Drafts" : "Copy to Session Drafts",
      });
    } else setDropCue({ kind: ratio < 0.5 ? "before" : "after", itemId: target.id });
  };

  // ── Rows ──────────────────────────────────────────────────────────────────
  const renderFolder = (row: Extract<SidebarRow, { kind: "folder" }>) => {
    const f = row.node.folder;
    const isCursor = focused && !pick && row.id === effectiveCursorId;
    const isCollapsed = Boolean(collapsed[f.id]) && !pick && !filterQuery;
    const runningCount = f.items.filter((i) => i.running).length;
    const label = pick?.labels.get(f.id);
    const isDrop = dropCue?.kind === "folder" && dropCue.folderId === f.id;
    const inPick = Boolean(pick);
    const isCurrentHome = pick?.mode === "move" && !label;
    const bound = props.folderBindings?.[f.id];
    const isRenaming = renaming?.id === f.id;
    const focusOn = focusFolderId === f.id;
    return (
      <Box
        key={f.id}
        data-ui-workspace-group={f.id}
        data-ui-cursor={isCursor ? "true" : undefined}
        onDragOver={(e) => {
          const types = Array.from(e.dataTransfer.types);
          if (![DND_WORKSPACE_ITEM, DND_SESSION_DRAFT, DND_T2_TAB].some((t) => types.includes(t)))
            return;
          e.preventDefault();
          setDropCue({ kind: "folder", folderId: f.id, label: `Move to ${f.name}` });
        }}
        onDrop={(e) => dropOnFolder(e, f.id)}
        sx={{
          display: "flex",
          alignItems: "center",
          gap: "2px",
          height: uiSize(32),
          mt: row.node.depth === 0 ? uiSize(4) : 0,
          pl: uiSize(row.node.depth * INDENT),
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: isDrop
            ? tokens.accent.focusFill
            : isCursor
              ? tokens.surface.selected
              : "transparent",
          opacity: isCurrentHome ? 0.5 : 1,
          "&:hover [data-folder-action]": { display: inPick ? "none" : "inline-flex" },
          "&:hover": { bgcolor: isCursor ? undefined : tokens.surface.hover },
        }}
      >
        <ButtonBase
          onClick={() => {
            if (pick && label) props.onPickTarget?.(f.id);
            else if (!pick) {
              props.onSelectFolder?.(f.id);
              props.onToggleFold?.(f.id);
            }
          }}
          aria-expanded={!isCollapsed}
          sx={{
            flex: 1,
            minWidth: 0,
            height: "100%",
            display: "flex",
            alignItems: "center",
            gap: uiSize(4),
            px: uiSize(6),
            justifyContent: "flex-start",
            textAlign: "left",
            borderRadius: "inherit",
            color: tokens.text.secondary,
          }}
        >
          {label ? (
            <PickLabel label={label} typed={pick?.typed} />
          ) : (
            <Box
              component="span"
              sx={{
                display: "inline-flex",
                width: uiSize(13.5),
                flexShrink: 0,
                "& svg": { fontSize: uiSize(13.5) },
              }}
            >
              {inPick ? null : isCollapsed ? (
                <ExpandMoreOutlined sx={{ transform: "rotate(-90deg)" }} />
              ) : (
                <ExpandMoreOutlined />
              )}
            </Box>
          )}
          {bound ? (
            <FolderSpecialOutlined
              sx={{ fontSize: UI_TYPE.base, color: tokens.accent.main, flexShrink: 0 }}
            />
          ) : (
            <FolderOutlined
              sx={{ fontSize: UI_TYPE.base, color: tokens.accent.main, flexShrink: 0 }}
            />
          )}
          {isRenaming ? (
            <RenameField
              value={renaming.value}
              onChange={renaming.onChange}
              inputRef={renameRef}
              onBlur={renaming.onCommit}
            />
          ) : (
            <Box
              component="span"
              title={bound ? `${f.name} — bound to ${f.binding}` : f.name}
              sx={{
                fontSize: UI_TYPE.sm,
                fontWeight: 680,
                color: tokens.text.primary,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                minWidth: 0,
              }}
            >
              {f.name}
            </Box>
          )}
          {!isRenaming ? (
            <Box
              component="span"
              sx={{
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: UI_TYPE.xs,
                color: tokens.text.muted,
                flexShrink: 0,
              }}
            >
              {String(f.items.length)}
            </Box>
          ) : null}
          {isCurrentHome ? (
            <Text role="micro" tone="muted" sx={{ flexShrink: 0, ml: uiSize(2) }}>
              current
            </Text>
          ) : null}
        </ButtonBase>
        {inPick || isRenaming ? null : isDrop && dropCue?.kind === "folder" ? (
          <StatusBadge label={dropCue.label} tone="accent" size="xs" />
        ) : (
          <>
            {isCollapsed && runningCount > 0 ? (
              <MicroBadge
                id="live"
                label="Running sessions"
                count={runningCount}
                tone="accent"
                icon={<LoadingMark tone="accent" size={10} />}
              />
            ) : null}
            {isCursor ? (
              <ChromeGroup label={`${f.name} actions`}>
                <GhostAction
                  label={`New session in ${f.name}`}
                  keyHint="A"
                  showKey={isCursor}
                  visible={isCursor}
                  onClick={() => props.onCreateIn?.("session", f.id)}
                >
                  <AddRounded />
                </GhostAction>
                <GhostAction
                  label={focusOn ? "Show all folders" : `Focus ${f.name}`}
                  // `⇧Z`: lowercase `z` is the fold prefix (`za` `zM` `zR`, C-07).
                  keyHint="⇧Z"
                  showKey={isCursor}
                  visible={isCursor}
                  active={focusOn}
                  onClick={() => props.onFocusFolder?.(focusOn ? null : f.id)}
                >
                  {focusOn ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                </GhostAction>
                <GhostAction
                  label={`Folder defaults for ${f.name}`}
                  keyHint="S"
                  showKey={isCursor}
                  visible={isCursor}
                  onClick={() => props.onOpenFolderDefaults?.(f.id)}
                >
                  <SettingsOutlined />
                </GhostAction>
              </ChromeGroup>
            ) : (
              <>
                <GhostAction
                  label={`New session in ${f.name}`}
                  keyHint="A"
                  showKey={false}
                  visible={false}
                  onClick={() => props.onCreateIn?.("session", f.id)}
                >
                  <AddRounded />
                </GhostAction>
                <GhostAction
                  label={focusOn ? "Show all folders" : `Focus ${f.name}`}
                  keyHint="⇧Z"
                  showKey={false}
                  visible={focusOn}
                  active={focusOn}
                  onClick={() => props.onFocusFolder?.(focusOn ? null : f.id)}
                >
                  {focusOn ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                </GhostAction>
                <GhostAction
                  label={`Folder defaults for ${f.name}`}
                  keyHint="S"
                  showKey={false}
                  visible={false}
                  onClick={() => props.onOpenFolderDefaults?.(f.id)}
                >
                  <SettingsOutlined />
                </GhostAction>
              </>
            )}
          </>
        )}
      </Box>
    );
  };

  const renderItem = (row: Extract<SidebarRow, { kind: "item" }>) => {
    const item = row.item;
    const isSelected = item.id === activeItemId;
    const isCursor = focused && !pick && item.id === effectiveCursorId;
    const moving = pick?.mode === "move" && pick.movingId === item.id;
    const label = pick && pick.mode !== "move" ? pick.labels.get(item.id) : undefined;
    const showBefore = dropCue?.kind === "before" && dropCue.itemId === item.id;
    const showAfter = dropCue?.kind === "after" && dropCue.itemId === item.id;
    const showCopy = dropCue?.kind === "copy" && dropCue.itemId === item.id;
    const reveal = revealId === item.id;
    const isRenaming = renaming?.id === item.id;
    const badges = item.badges ?? [];
    // L13: fill only — open = accent tint, cursor = neutral raised, both = deeper tint.
    const rowBg = showCopy
      ? tokens.tones.warning.bg
      : reveal
        ? tokens.accent.focusFill
        : isSelected && isCursor
          ? `color-mix(in srgb, ${tokens.accent.main} ${tokens.mode === "dark" ? 22 : 16}%, ${tokens.surface.subtle})`
          : isSelected && !pick
            ? tokens.accent.softBg
            : isCursor
              ? tokens.surface.selected
              : "transparent";
    const workers = item.attachedChildren?.filter((c) => c.relation === "spawned").length ?? 0;
    const forks = item.attachedChildren?.filter((c) => c.relation === "forked").length ?? 0;
    return (
      <Box
        key={item.id}
        data-ui-workspace-item={item.id}
        data-ui-item-kind={item.kind}
        data-ui-selected={isSelected ? "true" : undefined}
        data-ui-cursor={isCursor ? "true" : undefined}
        draggable={!pick && !isRenaming}
        onDragStart={(e) => {
          e.dataTransfer.setData(
            DND_WORKSPACE_ITEM,
            JSON.stringify({ workspaceId: row.folderId, itemId: item.id }),
          );
          e.dataTransfer.effectAllowed = "copyMove";
          dragging.current = { folderId: row.folderId, item };
        }}
        onDragEnd={() => {
          dragging.current = null;
          setDropCue(null);
        }}
        onDragOver={(e) => dragOverItem(e, item)}
        onDrop={(e) => dropOnItem(e, row.folderId, item)}
        sx={{
          position: "relative",
          ml: uiSize(row.depth * INDENT - INDENT),
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: rowBg,
          transition: "background-color 400ms",
          outline: moving ? `1px dashed ${tokens.accent.main}` : "none",
          outlineOffset: "-1px",
          "&::before": showBefore
            ? {
                content: '""',
                position: "absolute",
                top: 0,
                left: uiSize(6),
                right: uiSize(6),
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
                left: uiSize(6),
                right: uiSize(6),
                height: "2px",
                bgcolor: tokens.accent.main,
                borderRadius: "2px",
              }
            : undefined,
          "&:hover": {
            bgcolor: isSelected || isCursor || showCopy ? undefined : tokens.surface.hover,
          },
        }}
      >
        <ButtonBase
          // D-11: the cursor row hosts its own verb buttons (Rename/Move/Trash);
          // a <div role="button"> host avoids an invalid <button> in <button>.
          component="div"
          onClick={() => {
            if (pick && label) props.onPickTarget?.(item.id);
            else if (!pick) onSelectItem(item, row.folderId);
          }}
          title={`${item.title} — ${item.subtitle}`}
          sx={{
            width: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "stretch",
            gap: "2px",
            px: uiSize(6),
            py: uiSize(5),
            minHeight: uiSize(32),
            justifyContent: "center",
            textAlign: "left",
            borderRadius: "inherit",
            cursor: "default",
          }}
        >
          {/* Line 1: glyph · title · quiet meta (meta yields first; title keeps ≥ 40%). */}
          <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), minWidth: 0 }}>
            {label ? (
              <PickLabel label={label} typed={pick?.typed} />
            ) : (
              <Box
                component="span"
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: uiSize(15),
                  flexShrink: 0,
                  color: isSelected ? tokens.accent.main : tokens.text.muted,
                  // Drag affordance (no extra column): on hover the type glyph
                  // becomes a grip; the whole row stays draggable. Keyboard: ⇧J/⇧K, M.
                  cursor: pick ? undefined : "grab",
                  // V-03: the live status/kind glyph never hides on hover; the whole
                  // row is the drag handle (cursor: grab), so no grip swap.
                }}
                title={pick ? undefined : "Drag to reorder, into a folder or onto the tab bar · ⇧J/⇧K reorder · M move"}
              >
                <Box component="span" data-row-glyph="" sx={{ display: "inline-flex" }}>
                  {leadingGlyph(item, tokens)}
                </Box>
              </Box>
            )}
            {isRenaming ? (
              <RenameField
                value={renaming.value}
                onChange={renaming.onChange}
                inputRef={renameRef}
                onBlur={renaming.onCommit}
              />
            ) : (
              <Text
                role="caption"
                weight={isSelected ? UI_WEIGHT.strong : UI_WEIGHT.medium}
                truncate
                sx={{ flex: "0 1 auto", minWidth: "40%" }}
              >
                {item.title}
              </Text>
            )}
            {isRenaming ? null : isCursor ? (
              // Cursor-row verbs replace the meta (it yields first, L37): rename I · move M · trash X.
              <Box sx={{ flex: "1 1 0", minWidth: 0, display: "flex", justifyContent: "flex-end" }}>
                <ChromeGroup label={`${item.title} actions`}>
                  <GhostAction
                    label="Rename"
                    keyHint="I"
                    showKey
                    visible
                    onClick={() => props.onRename?.(item.id)}
                  >
                    <EditNoteOutlined />
                  </GhostAction>
                  <GhostAction
                    label="Move to folder or tab (drag works too · ⇧J/⇧K reorder)"
                    keyHint="M"
                    showKey
                    visible
                    onClick={() => props.onMove?.(item.id)}
                  >
                    <DriveFileMoveOutlined />
                  </GhostAction>
                  <GhostAction
                    label="Move to Trash"
                    keyHint="X"
                    showKey
                    visible
                    onClick={() => props.onTrash?.(item.id)}
                  >
                    <DeleteOutlineOutlined />
                  </GhostAction>
                </ChromeGroup>
              </Box>
            ) : (
              <Text
                role="micro"
                tone="muted"
                truncate
                sx={{ flex: "1 1 0", minWidth: 0, textAlign: "right" }}
              >
                {item.subtitle}
              </Text>
            )}
            {showCopy && dropCue?.kind === "copy" ? (
              <StatusBadge label={dropCue.label} tone="warning" size="xs" />
            ) : null}
          </Box>
          {/* Line 2 only when the row has facts: glyph badges, attention first. */}
          {badges.length > 0 || (item.attachedChildren?.length ?? 0) > 0 ? (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(6),
                pl: uiSize(21),
                minWidth: 0,
              }}
            >
              <MicroBadgeLine
                max={MICRO_BADGE_MAX}
                badges={badges.map((b) => ({
                  ...b,
                  icon: b.icon ? ROW_BADGE_ICON[b.icon] : undefined,
                }))}
              />
              <Box sx={{ flex: 1 }} />
              {item.attachedChildren && item.attachedChildren.length > 0 && !pick ? (
                <Box
                  component="span"
                  role="button"
                  tabIndex={0}
                  data-ui-attached-toggle={item.id}
                  aria-label={`${String(workers)} workers, ${String(forks)} forks`}
                  aria-expanded={Boolean(expandedParents[item.id])}
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedParents((p) => ({ ...p, [item.id]: !p[item.id] }));
                  }}
                  // K-11: reachable by Tab and operable by Enter/Space.
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    e.stopPropagation();
                    setExpandedParents((p) => ({ ...p, [item.id]: !p[item.id] }));
                  }}
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    height: uiSize(16),
                    px: uiSize(2),
                    borderRadius: `${String(UI_RADIUS.tail)}px`,
                    color: tokens.text.muted,
                    "& svg": { fontSize: uiSize(13.5) },
                    "&:hover": { color: tokens.text.primary, bgcolor: tokens.surface.hover },
                  }}
                >
                  {expandedParents[item.id] ? <ExpandLessOutlined /> : <ExpandMoreOutlined />}
                </Box>
              ) : null}
            </Box>
          ) : null}
        </ButtonBase>

        {item.attachedChildren &&
        item.attachedChildren.length > 0 &&
        expandedParents[item.id] &&
        !pick ? (
          <Box
            data-ui-attached-children={item.id}
            sx={{
              pl: uiSize(18),
              pr: uiSize(4),
              pb: uiSize(4),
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
                  gap: uiSize(4),
                  pl: uiSize(6),
                  pr: uiSize(4),
                  py: uiSize(3),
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
                    gap: uiSize(5),
                    justifyContent: "flex-start",
                    textAlign: "left",
                  }}
                >
                  {child.relation === "forked" ? (
                    <CallSplitOutlined
                      sx={{ fontSize: UI_TYPE.md, color: tokens.tones.warning.fg, flexShrink: 0 }}
                    />
                  ) : child.running ? (
                    <LoadingMark tone="info" size={10} />
                  ) : (
                    <SubdirectoryArrowRightOutlined
                      sx={{ fontSize: UI_TYPE.md, color: tokens.text.muted, flexShrink: 0 }}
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
                </ButtonBase>
                {onDetachChildToWorkspace ? (
                  <ButtonBase
                    data-ui-sidebar-detach={child.id}
                    aria-label={`Detach ${child.title} to standalone Session`}
                    title="Detach to a top-level Session"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDetachChildToWorkspace(child.id, row.folderId);
                    }}
                    sx={{
                      width: uiSize(18),
                      height: uiSize(18),
                      borderRadius: `${String(UI_RADIUS.tail)}px`,
                      color: tokens.text.muted,
                      flexShrink: 0,
                      "&:hover": { color: tokens.accent.main, bgcolor: tokens.accent.softBg },
                    }}
                  >
                    <OpenInNewOutlined sx={{ fontSize: uiSize(10.5) }} />
                  </ButtonBase>
                ) : null}
              </Box>
            ))}
          </Box>
        ) : null}
      </Box>
    );
  };

  const banner = pick ? (
    <Box sx={{ position: "sticky", top: 0, zIndex: 2, bgcolor: tokens.surface.subtle, pb: "1px" }}>
      <PickBanner
        icon={pick.mode === "move" ? <DriveFileMoveOutlined /> : <KeyboardOutlined />}
        title={pick.mode === "move" ? "Move" : pick.mode === "jump" ? "Open" : "Go to row"}
        subject={pick.mode === "move" ? (pick.subjectTitle ?? "") : undefined}
        typed={pick.typed}
        onCancel={() => props.onPickTarget?.("__cancel__")}
        hint={
          pick.mode === "move"
            ? `Letter to drop — a folder files it${pick.gapCount > 0 ? ", a tab gap keeps it as a tab" : ""}`
            : pick.mode === "jump"
              ? "Letter to open — lands in the Prompt"
              : "Letter to move the cursor"
        }
      />
      {pick.topLevelLabel ? (
        <ButtonBase
          onClick={() => props.onPickTarget?.("__top__")}
          sx={{
            mx: uiSize(6),
            mb: uiSize(4),
            px: uiSize(8),
            height: uiSize(28),
            gap: uiSize(6),
            display: "flex",
            justifyContent: "flex-start",
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            width: `calc(100% - ${uiSize(12)})`,
          }}
        >
          <PickLabel label={pick.topLevelLabel} typed={pick.typed} />
          <Text role="caption" weight={620}>
            Top level
          </Text>
        </ButtonBase>
      ) : null}
    </Box>
  ) : null;

  return (
    <Navigator
      focused={focused}
      onActivate={onActivate}
      views={[
        {
          id: "workspaces",
          label: "Workspace",
          icon: <FolderOutlined sx={{ fontSize: uiSize(15) }} />,
          shortcut: "␣S1",
        },
        {
          id: "automations",
          label: "Automations",
          icon: <ScheduleOutlined sx={{ fontSize: uiSize(15) }} />,
          shortcut: "␣S2",
          count: automations.length,
        },
        {
          id: "trash",
          label: "Trash",
          icon: <DeleteOutlineOutlined sx={{ fontSize: uiSize(15) }} />,
          shortcut: "␣S3",
          count: trashItems.length,
        },
      ]}
      activeViewId={view}
      onViewChange={(id) => onViewChange(id as SidebarView)}
      title={
        view === "workspaces"
          ? focusFolderId
            ? `FOLDER · ${(folders.find((w) => w.id === focusFolderId)?.name ?? "").toUpperCase()}`
            : "WORKSPACES"
          : view === "automations"
            ? "AUTOMATIONS"
            : "TRASH"
      }
      filterOpen={view === "workspaces" && !pick ? filterOpen : false}
      filterQuery={filterQuery}
      filterPlaceholder="Filter sessions & drafts…"
      filterIcon={<SearchOutlined sx={{ fontSize: uiSize(12.5) }} />}
      onFilterOpenChange={
        view === "workspaces"
          ? (open) => {
              onFilterOpenChange(open);
              if (!open) onFilterQueryChange("");
              if (open) onActivate();
            }
          : undefined
      }
      onFilterQueryChange={onFilterQueryChange}
      headerActions={
        view !== "workspaces" ? undefined : (
          // Create (FOCUS.md "Create"): `␣N` then a mnemonic letter; lands in the cursor's folder.
          <ChoiceMenu
            label={`New in ${createTargetName}`}
            chord="␣N"
            triggerIcon={<AddRounded sx={{ fontSize: uiSize(15) }} />}
            options={CREATE_OPTIONS}
            onChange={(kind) => {
              if (props.onCreateIn) props.onCreateIn(kind, createTargetId);
              else onNotify(`New ${kind} in ${createTargetName}`);
            }}
            open={createMenuOpen ?? false}
            onOpenChange={(open) => onCreateMenuOpenChange?.(open)}
          />
        )
      }
    >
      {view === "automations" ? (
        <Box
          sx={{ display: "flex", flexDirection: "column", gap: "1px", pt: uiSize(4) }}
          data-ui-sidebar-view="automations"
        >
          {automations.map((rule, i) => (
            <ButtonBase
              key={rule.id}
              data-ui-cursor={focused && i === (props.automationsCursor ?? 0) ? "true" : undefined}
              onClick={() => {
                props.onAutomationsCursor?.(i);
                onNotify(`Opened Automation "${rule.title}" (${rule.workspaceName})`);
              }}
              title={`${rule.title} — ${rule.workspaceName} · ${rule.schedule} · ${rule.status}`}
              sx={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: uiSize(6),
                px: uiSize(6),
                minHeight: uiSize(32),
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                textAlign: "left",
                bgcolor:
                  focused && i === (props.automationsCursor ?? 0) ? tokens.surface.selected : "transparent",
                "&:hover": { bgcolor: tokens.surface.hover },
              }}
            >
              <Box
                sx={{
                  width: uiSize(15),
                  display: "inline-flex",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <StatusDot tone={rule.tone} size={7} />
              </Box>
              <Text role="caption" weight={560} truncate sx={{ flex: "0 1 auto", minWidth: "40%" }}>
                {rule.title}
              </Text>
              <Text
                role="micro"
                tone="muted"
                truncate
                sx={{ flex: "1 1 0", minWidth: 0, textAlign: "right" }}
              >
                {`${rule.workspaceName} · ${rule.schedule}`}
              </Text>
            </ButtonBase>
          ))}
        </Box>
      ) : view === "trash" ? (
        <Box
          sx={{ display: "flex", flexDirection: "column", gap: "1px", pt: uiSize(4) }}
          data-ui-sidebar-view="trash"
        >
          {trashItems.length === 0 ? (
            <Text role="caption" tone="muted" sx={{ px: uiSize(6), py: uiSize(10) }}>
              Trash is empty.
            </Text>
          ) : (
            trashItems.map((item, i) => {
              // V-07: a stale cursor past the end (after a restore) lands on the last row.
              const isCursor =
                focused && i === Math.min(Math.max(0, props.trashCursor ?? 0), trashItems.length - 1);
              return (
                <Box
                  key={item.id}
                  data-ui-trash-item={item.id}
                  data-ui-cursor={isCursor ? "true" : undefined}
                  onClick={() => props.onTrashCursor?.(i)}
                  title={`${item.title} — from ${item.originalWorkspaceName} · ${item.meta}`}
                  sx={{
                    position: "relative",
                    display: "flex",
                    alignItems: "center",
                    gap: uiSize(6),
                    px: uiSize(6),
                    minHeight: uiSize(32),
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    bgcolor: isCursor ? tokens.surface.selected : "transparent",
                    "&:hover": { bgcolor: isCursor ? undefined : tokens.surface.hover },
                    "&:hover [data-folder-action]": { display: "inline-flex" },
                  }}
                >
                  <Box
                    sx={{
                      width: uiSize(15),
                      display: "inline-flex",
                      justifyContent: "center",
                      flexShrink: 0,
                      color: tokens.text.muted,
                    }}
                  >
                    {leadingGlyph(
                      { id: item.id, kind: item.kind, title: item.title, subtitle: "" },
                      tokens,
                    )}
                  </Box>
                  <Text
                    role="caption"
                    weight={540}
                    truncate
                    sx={{ flex: "0 1 auto", minWidth: "40%", color: tokens.text.secondary }}
                  >
                    {item.title}
                  </Text>
                  <Text
                    role="micro"
                    tone="muted"
                    truncate
                    sx={{ flex: "1 1 0", minWidth: 0, textAlign: "right" }}
                  >
                    {`${item.originalWorkspaceName} · ${item.meta.replace(/^\w+ · /, "")}`}
                  </Text>
                  {(() => {
                    // Non-cursor rows keep hover-revealed ghosts (L-14); the cursor
                    // row frames them as a group with their keys.
                    const ghosts = (
                      <>
                      <GhostAction
                        label={`Restore to ${item.originalWorkspaceName}`}
                        keyHint="R"
                        showKey={isCursor}
                        visible={isCursor}
                        onClick={() => onRestoreTrashItem(item)}
                      >
                        <RestoreFromTrashOutlined />
                      </GhostAction>
                      <GhostAction
                        label="Delete permanently"
                        keyHint="X"
                        showKey={isCursor}
                        visible={isCursor}
                        onClick={() => props.onPurgeTrashItem?.(item)}
                      >
                        <DeleteForeverOutlined />
                      </GhostAction>
                      </>
                    );
                    return isCursor ? (
                      <ChromeGroup label={`${item.title} actions`}>{ghosts}</ChromeGroup>
                    ) : (
                      ghosts
                    );
                  })()}
                </Box>
              );
            })
          )}
          <Text role="micro" tone="muted" sx={{ px: uiSize(6), pt: uiSize(8) }}>
            Restore returns an item to its folder. Items are deleted after 30 days.
          </Text>
        </Box>
      ) : rows.length === 0 ? (
        <Box
          data-ui-navigator-empty="true"
          sx={{
            px: uiSize(10),
            py: uiSize(14),
            display: "flex",
            flexDirection: "column",
            gap: uiSize(8),
            alignItems: "flex-start",
          }}
        >
          <Text role="caption" tone="muted">
            {`No match for "${filterQuery}" in this tree`}
          </Text>
          <Action
            variant="subtle"
            shortcut="␣␣"
            icon={<SearchOutlined sx={{ fontSize: uiSize(12.5) }} />}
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
        <Box
          data-ui-workspaces-tree="true"
          data-ui-pick-mode={pick?.mode}
          onDragLeave={(e) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null))
              setDropCue(null);
          }}
          sx={{ display: "flex", flexDirection: "column", gap: "1px" }}
        >
          {banner}
          {rows.map((row) => (row.kind === "folder" ? renderFolder(row) : renderItem(row)))}
          {focusFolderId && !pick ? (
            <ButtonBase
              onClick={() => props.onFocusFolder?.(null)}
              sx={{
                mt: uiSize(6),
                mx: uiSize(6),
                height: uiSize(28),
                gap: uiSize(6),
                justifyContent: "flex-start",
                px: uiSize(6),
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                color: tokens.text.secondary,
                "&:hover": { bgcolor: tokens.surface.hover },
              }}
            >
              <FullscreenExitOutlined sx={{ fontSize: uiSize(13.5) }} />
              <Text role="micro">{`Showing ${folderPathName(focusFolderId)} only`}</Text>
              <Keycap keys="⇧Z" size="xs" />
            </ButtonBase>
          ) : null}
        </Box>
      )}
    </Navigator>
  );
}

function RenameField({
  value,
  onChange,
  inputRef,
  onBlur,
}: {
  value: string;
  onChange: (v: string) => void;
  inputRef: React.MutableRefObject<HTMLInputElement | null>;
  onBlur: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="input"
      ref={inputRef}
      autoFocus
      value={value}
      aria-label="Rename"
      data-ui-rename="true"
      onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
      onBlur={onBlur}
      onClick={(e: React.MouseEvent) => e.stopPropagation()}
      sx={{
        all: "unset",
        boxSizing: "border-box",
        flex: 1,
        minWidth: 0,
        height: uiSize(22),
        px: uiSize(4),
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.md,
        fontWeight: 600,
        color: tokens.text.primary,
        bgcolor: tokens.surface.panel,
        border: `1px solid ${tokens.accent.softBorder}`,
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        caretColor: tokens.accent.main,
      }}
    />
  );
}
