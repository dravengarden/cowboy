import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box } from "@mui/material";
import {
  ArticleOutlined,
  EditNoteOutlined,
  LanguageOutlined,
  StorageOutlined,
} from "@mui/icons-material";
import { ModalLayer, StatusDot, useUiTokens } from "@cowboy/web/ui";
import {
  SIDEBAR_ACCOUNTS,
  SIDEBAR_DEMO_NOW,
  SIDEBAR_EXTRA_ROW_FACTS,
  SIDEBAR_SEED_FOLDER_DEFAULTS,
  SIDEBAR_SEED_SUBFOLDERS,
  SIDEBAR_SEED_VISIT_MINUTES,
  providerPresets,
  sidebarPickLabels,
  type SidebarFolderDefaults,
} from "../../runtime/sidebarFlowFixtures";
import type { TrashItemFixture, WorkspaceGroup, WorkspaceItem } from "./cockpitFixtures";
import {
  closeTabs,
  findItem,
  folderAncestors,
  folderDescendants,
  folderPath,
  folderTreeOrder,
  moveTab,
  normalizeTabs,
  placeTabAtGap,
  sidebarRows,
  tabDropGaps,
  type FolderParents,
  type SidebarRow,
  type TabCloseScope,
  type TopTab,
} from "./desktopSidebarModel";
import { DesktopCreateDialog, type CreateKind, type CreateResult } from "./DesktopCreateSession";
import { DesktopFolderDefaults } from "./DesktopFolderDefaults";
import { GroupKeyPanel, PickScrim } from "./DesktopMovePick";
import { DesktopRecent, type RecentEntry } from "./DesktopRecent";
import { DesktopTopTabStrip, type TabMenuAction, type TopTabView } from "./DesktopTopTabStrip";
import type { DesktopKeyHandler } from "./desktopFormRows";
import { DesktopConfirmModal } from "./DesktopKeyboardModals";
import {
  SIDEBAR_LEADER_EVENT,
  exclusiveLayerOpen,
  imeOwnsKey,
  isBrowserChord,
  isEditableTarget,
  physicalKey,
  type SidebarLeaderChord,
} from "./desktopKeyOwnership";
import type { SidebarView } from "./DesktopWorkspaceSidebar";

export type PickMode = "move" | "jump" | "mark";

export interface PickTarget {
  readonly label: string;
  readonly kind: "folder" | "top" | "gap" | "row";
  /** Folder id, row id, or the gap index as a string. */
  readonly ref: string;
}

export interface PickState {
  readonly mode: PickMode;
  readonly typed: string;
  readonly targets: readonly PickTarget[];
  readonly subject?: { kind: "item" | "folder"; id: string; title: string } | undefined;
}

export interface SidebarFlowsInput {
  workspaces: readonly WorkspaceGroup[];
  setWorkspaces: React.Dispatch<React.SetStateAction<WorkspaceGroup[]>>;
  trashItems: readonly TrashItemFixture[];
  setTrashItems: React.Dispatch<React.SetStateAction<TrashItemFixture[]>>;
  activeItemId: string;
  openItem: (item: WorkspaceItem, preserveNavFocus?: boolean) => void;
  focusedPaneId: string;
  setFocusedPaneId: (id: "nav" | "prompt" | "pane-1") => void;
  navCursorId: string;
  setNavCursorId: (id: string) => void;
  sidebarView: SidebarView;
  setSidebarView: (view: SidebarView) => void;
  showSidebar: boolean;
  setShowSidebar: (show: boolean) => void;
  navFilterQuery: string;
  setNavFilterOpen: (open: boolean) => void;
  leaderOpen: boolean;
  setLeaderOpen: (open: boolean) => void;
  pendingChordRef: React.MutableRefObject<string | null>;
  /** A hub modal, BTW, inspector or Resize mode owns the keys. */
  blocked: boolean;
  createMenuOpen: boolean;
  notifyWithUndo: (msg: string, undo?: () => void) => void;
  onRestoreTrashItem: (item: TrashItemFixture) => void;
  /** `␣␣` with nothing to label (empty or no-match filter) opens the global picker (N3). */
  onOpenPicker?: (() => void) | undefined;
  /** Automations view (`␣S2`): its rows get a cursor and keys (L-14). */
  automationsCount?: number | undefined;
  onOpenAutomation?: ((index: number) => void) | undefined;
}

type Dialog =
  | { kind: "create"; createKind: CreateKind; folderId: string }
  | { kind: "defaults"; folderId: string }
  | { kind: "recent" }
  | { kind: "purge"; item: TrashItemFixture }
  | { kind: "trash"; id: string }
  | null;

const KIND_LABEL: Record<WorkspaceItem["kind"], RecentEntry["kindLabel"]> = {
  session: "Session",
  draft: "Draft",
  doc: "Doc",
  remote: "Browser",
  db: "Database",
};

function itemGlyph(item: WorkspaceItem): React.ReactNode {
  if (item.kind === "draft") return <EditNoteOutlined />;
  if (item.kind === "doc") return <ArticleOutlined />;
  if (item.kind === "remote") return <LanguageOutlined />;
  if (item.kind === "db") return <StorageOutlined />;
  return <StatusDot tone={item.running ? "accent" : (item.tone ?? "neutral")} size={7} />;
}

const isTypingTarget = isEditableTarget;

/** Vim's `timeoutlen` for the sidebar's `g`/`z` sequences. */
const SEQUENCE_TIMEOUT_MS = 1000;

/**
 * The controller for every sidebar / top-tab / Create flow of the v4 draft.
 * One capture-phase key handler runs first and consumes only what these flows
 * own; everything else reaches the cockpit's router untouched.
 */
/** Move pick leaves the sidebar and the top tabs lit (stable identity, L-23). */
const PICK_SCRIM_HOLES: readonly string[] = ["[data-ui-sidebar-pane]", "[data-ui-top-tabs]"];

export function useDesktopSidebarFlows(input: SidebarFlowsInput) {
  const tokens = useUiTokens();
  const mountedAt = useRef(Date.now());
  const now = () => SIDEBAR_DEMO_NOW + (Date.now() - mountedAt.current);
  const idSeq = useRef(0);
  const nextId = (prefix: string) => `${prefix}-${String((idSeq.current += 1))}`;

  // ── Folder structure, defaults, overrides ────────────────────────────────
  const [parents, setParents] = useState<Record<string, string | undefined>>(() =>
    Object.fromEntries(SIDEBAR_SEED_SUBFOLDERS.map((f) => [f.id, f.parentId])),
  );
  const [folderDefaults, setFolderDefaults] = useState<Record<string, SidebarFolderDefaults>>(() => ({
    ...SIDEBAR_SEED_FOLDER_DEFAULTS,
  }));
  const [titleOverrides, setTitleOverrides] = useState<Record<string, string>>({});
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [focusFolderId, setFocusFolderId] = useState<string | null>(null);
  const [revealId, setRevealId] = useState<string | null>(null);

  // Seed nested folders once (and again after a fixture reseed drops them).
  const seedMissing = SIDEBAR_SEED_SUBFOLDERS.some(
    (f) => input.workspaces.some((w) => w.id === f.parentId) && !input.workspaces.some((w) => w.id === f.id),
  );
  useEffect(() => {
    if (!seedMissing) return;
    input.setWorkspaces((prev) => {
      let next = [...prev];
      for (const seed of SIDEBAR_SEED_SUBFOLDERS) {
        if (next.some((w) => w.id === seed.id) || !next.some((w) => w.id === seed.parentId)) continue;
        const adopted: WorkspaceItem[] = [];
        next = next.map((w) => {
          const keep = w.items.filter((i) => {
            const take = seed.adoptTitles.includes(i.title);
            if (take) adopted.push(i);
            return !take;
          });
          return keep.length === w.items.length ? w : { ...w, items: keep };
        });
        const parentIdx = next.findIndex((w) => w.id === seed.parentId);
        next.splice(parentIdx + 1, 0, { id: seed.id, name: seed.name, binding: seed.binding, items: adopted });
      }
      return next;
    });
  }, [seedMissing]); // eslint-disable-line react-hooks/exhaustive-deps

  const folders: WorkspaceGroup[] = useMemo(
    () =>
      input.workspaces.map((w) => ({
        ...w,
        items: w.items.map((i) => {
          const extra = SIDEBAR_EXTRA_ROW_FACTS[i.title];
          const title = titleOverrides[i.id] ?? i.title;
          return extra || title !== i.title
            ? {
                ...i,
                title,
                badges: extra ? [...extra.filter((b) => b.tone === "error" || b.tone === "warning"), ...(i.badges ?? []), ...extra.filter((b) => b.tone !== "error" && b.tone !== "warning")] : i.badges,
              }
            : i;
        }),
      })),
    [input.workspaces, titleOverrides],
  );
  const allItems = folders.flatMap((f) => f.items);
  const folderName = (id: string) => folders.find((f) => f.id === id)?.name ?? id;

  // ── Tabs, visits ─────────────────────────────────────────────────────────
  const [tabs, setTabs] = useState<TopTab[]>(() => {
    const ids = input.workspaces.flatMap((w) => w.items.map((i) => i.id)).slice(0, 9);
    return ids.map((id, i) => ({ id, pinned: i === 0, preview: i === ids.length - 1 }));
  });
  const [closedStack, setClosedStack] = useState<{ tab: TopTab; index: number }[]>([]);
  const [visits, setVisits] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const item of input.workspaces.flatMap((w) => w.items)) {
      const m = SIDEBAR_SEED_VISIT_MINUTES[item.title];
      if (m !== undefined) out[item.id] = SIDEBAR_DEMO_NOW - m * 60_000;
    }
    return out;
  });
  const [visibleTabIds, setVisibleTabIds] = useState<readonly string[]>([]);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [tabsGroupOpen, setTabsGroupOpen] = useState(false);
  const prevActive = useRef(input.activeItemId);

  // The item on screen always has a tab; browsing replaces the preview tab.
  useEffect(() => {
    const id = input.activeItemId;
    setVisits((v) => ({ ...v, [id]: now() }));
    setTabs((prev) => {
      if (prev.some((t) => t.id === id)) return prev;
      const from = prev.findIndex((t) => t.id === prevActive.current);
      const withoutPreview = prev.filter((t) => !t.preview);
      const at = from >= 0 ? Math.min(withoutPreview.length, withoutPreview.findIndex((t) => t.id === prevActive.current) + 1) : withoutPreview.length;
      const next = [...withoutPreview];
      next.splice(Math.max(0, at), 0, { id, pinned: false, preview: true });
      return normalizeTabs(next);
    });
    prevActive.current = id;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.activeItemId]);

  // Drop tabs whose item no longer exists (trashed).
  const liveTabs = tabs.filter((t) => allItems.some((i) => i.id === t.id));

  const open = (id: string, preserveNavFocus = false) => {
    const found = findItem(folders, id);
    if (found) input.openItem(found.item, preserveNavFocus);
  };
  const mostRecentOther = (exclude: ReadonlySet<string>): string | undefined =>
    Object.entries(visits)
      .filter(([id]) => !exclude.has(id) && allItems.some((i) => i.id === id))
      .sort((a, b) => b[1] - a[1])[0]?.[0];

  const closeTabsBy = (id: string, scope: TabCloseScope) => {
    const before = liveTabs;
    const { next, closed } = closeTabs(before, id, scope);
    if (closed.length === 0) {
      input.notifyWithUndo(scope === "one" ? "The last tab stays open" : "Nothing to close — pinned tabs stay");
      return;
    }
    setTabs(next);
    setClosedStack((s) => [...s, ...closed.map((t) => ({ tab: t, index: before.findIndex((b) => b.id === t.id) }))]);
    if (closed.some((t) => t.id === input.activeItemId)) {
      const remaining = new Set(next.map((t) => t.id));
      const target =
        Object.entries(visits)
          .filter(([vid]) => remaining.has(vid))
          .sort((a, b) => b[1] - a[1])[0]?.[0] ?? next[0]?.id;
      if (target) open(target);
    }
    const what =
      closed.length === 1
        ? `Closed tab "${findItem(folders, closed[0]!.id)?.item.title ?? ""}"`
        : `Closed ${String(closed.length)} tabs`;
    input.notifyWithUndo(`${what} — the ${closed.length === 1 ? "item stays" : "items stay"} in the sidebar`, () => {
      setTabs(before);
      setClosedStack((s) => s.slice(0, Math.max(0, s.length - closed.length)));
    });
  };
  const togglePin = (id: string) =>
    setTabs((prev) => normalizeTabs(prev.map((t) => (t.id === id ? { ...t, pinned: !t.pinned, preview: false } : t))));
  const keep = (id: string) => setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, preview: false } : t)));
  const reopen = () => {
    const last = closedStack[closedStack.length - 1];
    if (!last) {
      input.notifyWithUndo("No closed tab to reopen");
      return;
    }
    setClosedStack((s) => s.slice(0, -1));
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== last.tab.id);
      next.splice(Math.min(last.index, next.length), 0, { ...last.tab, preview: false });
      return normalizeTabs(next);
    });
    open(last.tab.id);
  };
  const stepTab = (dir: -1 | 1) => {
    const idx = liveTabs.findIndex((t) => t.id === input.activeItemId);
    const next = liveTabs[(idx + dir + liveTabs.length) % liveTabs.length];
    if (next) open(next.id);
  };

  // ── Dialogs & menus ──────────────────────────────────────────────────────
  const [dialog, setDialog] = useState<Dialog>(null);
  const dialogKeyRef = useRef<DesktopKeyHandler | null>(null);
  const defaultsCloseRef = useRef<(() => void) | null>(null);
  const menuKeyRef = useRef<DesktopKeyHandler | null>(null);

  // ── Rename ───────────────────────────────────────────────────────────────
  const [renaming, setRenaming] = useState<{ id: string; kind: "item" | "folder"; value: string } | null>(null);
  const startRename = (id: string) => {
    const folder = folders.find((f) => f.id === id);
    const found = findItem(folders, id);
    if (!folder && !found) return;
    input.setShowSidebar(true);
    input.setSidebarView("workspaces");
    input.setFocusedPaneId("nav");
    input.setNavCursorId(id);
    if (found) {
      // Reveal the row: open its folder chain.
      setCollapsed((c) => {
        const next = { ...c, [found.folderId]: false };
        for (const a of folderAncestors(found.folderId, parents)) next[a] = false;
        return next;
      });
    }
    setRenaming({ id, kind: folder ? "folder" : "item", value: folder ? folder.name : found!.item.title });
  };
  const commitRename = () => {
    if (!renaming) return;
    const value = renaming.value.trim();
    const { id, kind } = renaming;
    setRenaming(null);
    if (!value) return;
    if (kind === "folder") {
      const before = input.workspaces;
      const old = folderName(id);
      if (old === value) return;
      input.setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, name: value } : w)));
      input.notifyWithUndo(`Renamed folder "${old}" → "${value}"`, () => input.setWorkspaces([...before]));
    } else {
      const old = findItem(folders, id)?.item.title ?? "";
      if (old === value) return;
      const before = titleOverrides;
      setTitleOverrides((o) => ({ ...o, [id]: value }));
      input.notifyWithUndo(`Renamed "${old}" → "${value}"`, () => setTitleOverrides(before));
    }
  };

  // ── Trash ────────────────────────────────────────────────────────────────
  const [trashCursor, setTrashCursor] = useState(0);
  const [automationsCursor, setAutomationsCursor] = useState(0);
  const trashItem = (id: string) => {
    const found = findItem(folders, id);
    if (!found) return;
    const beforeWs = input.workspaces;
    const beforeTrash = input.trashItems;
    const beforeTabs = tabs;
    const { item, folderId } = found;
    input.setWorkspaces((prev) =>
      prev.map((w) => (w.id === folderId ? { ...w, items: w.items.filter((i) => i.id !== id) } : w)),
    );
    input.setTrashItems((prev) => [
      {
        id: item.id,
        kind: item.kind,
        originalWorkspaceId: folderId,
        originalWorkspaceName: folderPath(folderId, folders, parents),
        title: item.title,
        meta: `${KIND_LABEL[item.kind]} · 30d left`,
      },
      ...prev,
    ]);
    setTabs((prev) => prev.filter((t) => t.id !== id));
    // Move the cursor to the neighbour so `X` can repeat.
    const rows = treeRows;
    const ri = rows.findIndex((r) => r.id === id);
    const neighbour = rows[ri + 1]?.kind === "item" ? rows[ri + 1] : rows[ri - 1];
    if (neighbour) input.setNavCursorId(neighbour.id);
    if (input.activeItemId === id) {
      const target = mostRecentOther(new Set([id]));
      if (target) open(target, true);
    }
    input.notifyWithUndo(
      `Moved "${item.title}" to Trash — ${item.kind === "session" ? "its runtime stops; " : ""}restorable for 30 days (␣S3)`,
      () => {
        input.setWorkspaces([...beforeWs]);
        input.setTrashItems([...beforeTrash]);
        setTabs(beforeTabs);
      },
    );
  };
  /** L65/L81: every delete confirms first — idle or running; the Undo toast follows. */
  const requestTrash = (id: string) => {
    if (findItem(folders, id)) setDialog({ kind: "trash", id });
  };
  const restore = (t: TrashItemFixture) => {
    input.onRestoreTrashItem(t);
  };

  // ── Create ───────────────────────────────────────────────────────────────
  const createIn = (kind: CreateKind, folderId?: string) => {
    const target =
      folderId ??
      (() => {
        const row = treeRows.find((r) => r.id === input.navCursorId);
        if (row) return row.kind === "folder" ? row.id : row.folderId;
        return findItem(folders, input.activeItemId)?.folderId ?? folders[0]?.id ?? "";
      })();
    setDialog({ kind: "create", createKind: kind, folderId: target });
  };
  const onCreate = (r: CreateResult) => {
    setDialog(null);
    const beforeWs = input.workspaces;
    const beforeParents = parents;
    if (r.kind === "folder") {
      const id = nextId("folder");
      input.setWorkspaces((prev) => [...prev, { id, name: r.title, binding: r.project ?? "inherits", items: [] }]);
      setParents((p) => ({ ...p, [id]: r.parentId }));
      if (r.project) setFolderDefaults((d) => ({ ...d, [id]: { project: r.project } }));
      if (r.parentId) setCollapsed((c) => ({ ...c, [r.parentId!]: false }));
      input.setNavCursorId(id);
      input.setFocusedPaneId("nav");
      input.notifyWithUndo(`Created folder "${r.title}"${r.parentId ? ` in ${folderName(r.parentId)}` : ""}`, () => {
        input.setWorkspaces([...beforeWs]);
        setParents(beforeParents);
      });
      return;
    }
    const id = nextId(r.kind === "session" ? "new-session" : r.kind === "draft" ? "new-draft" : "new-browser");
    const account = SIDEBAR_ACCOUNTS.find((a) => a.id === (r.kind === "session" || r.kind === "browser" ? r.account : ""));
    const item: WorkspaceItem =
      r.kind === "session"
        ? {
            id,
            kind: "session",
            title: r.title || "New session",
            subtitle: `${r.machine} · ${providerPresets(r.provider).find((p) => p.id === r.preset)?.name ?? r.preset} · ${account?.name ?? ""}`,
            tone: "accent",
            running: true,
          }
        : r.kind === "draft"
          ? { id, kind: "draft", title: r.title || "Untitled draft", subtitle: "Draft · local", draftBody: "" }
          : {
              id,
              kind: "remote",
              title: r.title || `Chromium · ${account?.name ?? ""}`,
              subtitle: `Isolated browser · ${r.machine}`,
              tone: "success",
            };
    input.setWorkspaces((prev) => prev.map((w) => (w.id === r.folderId ? { ...w, items: [...w.items, item] } : w)));
    setCollapsed((c) => ({ ...c, [r.folderId]: false }));
    // Created items open as kept tabs.
    setTabs((prev) => normalizeTabs([...prev.filter((t) => !t.preview || t.id === input.activeItemId), { id, pinned: false, preview: false }]));
    setTimeout(() => {
      input.openItem(item);
      input.setNavCursorId(id);
      input.setFocusedPaneId(r.kind === "session" ? "prompt" : "pane-1");
    }, 0);
    const beforeTabs = tabs;
    const beforeActive = input.activeItemId;
    const beforeCursor = input.navCursorId;
    input.notifyWithUndo(
      r.kind === "session"
        ? `Starting "${item.title}" in ${folderPath(r.folderId, folders, parents)} on ${r.machine}`
        : `Created ${r.kind === "draft" ? "draft" : "remote browser"} "${item.title}" in ${folderName(r.folderId)}`,
      () => {
        // Undo leaves no orphan tab, selection or cursor on the removed id (L-14).
        input.setWorkspaces([...beforeWs]);
        setTabs(beforeTabs);
        input.setNavCursorId(beforeCursor);
        open(beforeActive);
      },
    );
  };

  // ── Rows & pick modes ────────────────────────────────────────────────────
  const [pick, setPick] = useState<PickState | null>(null);
  const pickFocusRestore = useRef<string | null>(null);
  const cancelPick = () => {
    if (pick?.mode === "move" && pickFocusRestore.current) setFocusFolderId(pickFocusRestore.current);
    pickFocusRestore.current = null;
    setPick(null);
  };
  // `g`/`z` sequences: armed-at timestamps (0 = idle), Vim timeoutlen.
  const pendingZ = useRef(0);
  const pendingG = useRef(0);
  const query = input.navFilterQuery.trim().toLowerCase();
  const scoped = focusFolderId
    ? folders.filter((f) => f.id === focusFolderId || folderAncestors(f.id, parents).includes(focusFolderId))
    : folders;
  const treeRows: SidebarRow[] = useMemo(() => {
    if (pick?.mode === "move") {
      return sidebarRows(scoped, parents, {}, {
        expandAll: true,
        foldersOnly: true,
        keepItemId: pick.subject?.kind === "item" ? pick.subject.id : undefined,
      });
    }
    const base = sidebarRows(scoped, parents, collapsed, { expandAll: pick?.mode === "jump" || Boolean(query) });
    if (!query) return base;
    // Filter in place (N3): matching items plus the folders that hold them.
    const keepItems = new Set(
      base
        .filter((r) => r.kind === "item" && `${r.item.title} ${r.item.subtitle} ${r.item.kind}`.toLowerCase().includes(query))
        .map((r) => r.id),
    );
    const keepFolders = new Set<string>();
    for (const r of base) {
      if (r.kind === "item" && keepItems.has(r.id)) {
        keepFolders.add(r.folderId);
        for (const a of folderAncestors(r.folderId, parents)) keepFolders.add(a);
      }
      if (r.kind === "folder" && r.node.folder.name.toLowerCase().includes(query)) keepFolders.add(r.id);
    }
    return base.filter((r) => (r.kind === "item" ? keepItems.has(r.id) : keepFolders.has(r.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, parents, collapsed, pick, query]);

  const cursorRow = treeRows.find((r) => r.id === input.navCursorId);

  const startMovePick = (subjectId: string) => {
    const folder = folders.find((f) => f.id === subjectId);
    const found = findItem(folders, subjectId);
    if (!folder && !found) return;
    // Move pick widens to every folder; cancelling restores the focus (L-14).
    pickFocusRestore.current = focusFolderId;
    setFocusFolderId(null);
    input.setShowSidebar(true);
    input.setSidebarView("workspaces");
    input.setNavFilterOpen(false);
    const tree = folderTreeOrder(folders, parents);
    const excluded = folder
      ? new Set([folder.id, ...folderDescendants(folder.id, parents), ...(parents[folder.id] ? [parents[folder.id]!] : [])])
      : new Set([found!.folderId]);
    const folderTargets = tree.filter((n) => !excluded.has(n.folder.id)).map((n) => ({ kind: "folder" as const, ref: n.folder.id }));
    const topTarget = folder && parents[folder.id] ? [{ kind: "top" as const, ref: "__top__" }] : [];
    // Tab gaps: only around tabs actually on screen, within the item's group.
    const valid = found ? new Set(tabDropGaps(liveTabs, subjectId)) : new Set<number>();
    const gapSet = new Set<number>();
    for (const vid of visibleTabIds) {
      const i = liveTabs.findIndex((t) => t.id === vid);
      if (i < 0) continue;
      if (valid.has(i)) gapSet.add(i);
      if (valid.has(i + 1)) gapSet.add(i + 1);
    }
    const gapTargets = [...gapSet].sort((a, b) => a - b).map((g) => ({ kind: "gap" as const, ref: String(g) }));
    const all = [...folderTargets, ...topTarget, ...gapTargets];
    const labels = sidebarPickLabels(all.length);
    setPick({
      mode: "move",
      typed: "",
      targets: all.map((t, i) => ({ ...t, label: labels[i]! })),
      subject: { kind: folder ? "folder" : "item", id: subjectId, title: folder ? folder.name : found!.item.title },
    });
  };
  const startJump = () => {
    const rows = sidebarRows(scoped, parents, collapsed, { expandAll: true }).filter(
      (r) => r.kind === "item" && (!query || treeRows.some((t) => t.id === r.id)),
    );
    if (rows.length === 0 && input.onOpenPicker) {
      // Nothing to label: fall back to the global fuzzy search (N3).
      input.onOpenPicker();
      return;
    }
    input.setShowSidebar(true);
    input.setSidebarView("workspaces");
    const labels = sidebarPickLabels(rows.length);
    setPick({ mode: "jump", typed: "", targets: rows.map((r, i) => ({ kind: "row", ref: r.id, label: labels[i]! })) });
  };
  const startMark = () => {
    const labels = sidebarPickLabels(treeRows.length);
    setPick({ mode: "mark", typed: "", targets: treeRows.map((r, i) => ({ kind: "row", ref: r.id, label: labels[i]! })) });
  };

  const reveal = (id: string, folderId: string) => {
    setCollapsed((c) => {
      const next = { ...c, [folderId]: false };
      for (const a of folderAncestors(folderId, parents)) next[a] = false;
      return next;
    });
    input.setNavCursorId(id);
    setRevealId(id);
    setTimeout(() => setRevealId((r) => (r === id ? null : r)), 1400);
  };

  const commitPick = (state: PickState, target: PickTarget) => {
    setPick(null);
    if (state.mode === "jump") {
      const found = findItem(folders, target.ref);
      if (!found) return;
      input.openItem(found.item);
      input.setNavCursorId(found.item.id);
      input.setFocusedPaneId(found.item.kind === "session" ? "prompt" : "pane-1");
      return;
    }
    if (state.mode === "mark") {
      input.setNavCursorId(target.ref);
      return;
    }
    const subject = state.subject!;
    const beforeWs = input.workspaces;
    const beforeParents = parents;
    const beforeTabs = tabs;
    if (target.kind === "gap") {
      const gap = Number(target.ref);
      const placed = placeTabAtGap(tabs.filter((t) => allItems.some((i) => i.id === t.id)), subject.id, gap);
      setTabs(placed);
      // The slot it actually lands in (a rightward move shifts by one, L-14).
      const slot = placed.findIndex((t) => t.id === subject.id) + 1;
      input.notifyWithUndo(`Kept "${subject.title}" as tab ${String(slot)}`, () => setTabs(beforeTabs));
      return;
    }
    if (subject.kind === "folder") {
      const to = target.kind === "top" ? undefined : target.ref;
      setParents((p) => ({ ...p, [subject.id]: to }));
      if (to) reveal(subject.id, to);
      input.notifyWithUndo(`Moved folder "${subject.title}" → ${to ? folderPath(to, folders, parents) : "Top level"}`, () =>
        setParents(beforeParents),
      );
      return;
    }
    const found = findItem(folders, subject.id);
    if (!found) return;
    const raw = input.workspaces.flatMap((w) => w.items).find((i) => i.id === subject.id)!;
    input.setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === found.folderId
          ? { ...w, items: w.items.filter((i) => i.id !== subject.id) }
          : w.id === target.ref
            ? { ...w, items: [...w.items, raw] }
            : w,
      ),
    );
    reveal(subject.id, target.ref);
    input.notifyWithUndo(`Moved "${subject.title}" → ${folderPath(target.ref, folders, parents)}`, () =>
      input.setWorkspaces([...beforeWs]),
    );
  };

  const handlePickKey = (e: KeyboardEvent, state: PickState) => {
    const k = e.key;
    if (k === "Escape") return cancelPick();
    if (k === "Backspace") return setPick({ ...state, typed: "" });
    if (k.length !== 1 || !/[a-z]/i.test(k) || e.metaKey || e.ctrlKey || e.altKey) return; // ignored
    const typed = state.typed + k.toLowerCase();
    const hit = state.targets.find((t) => t.label === typed);
    if (hit) return commitPick(state, hit);
    if (state.targets.some((t) => t.label.startsWith(typed))) setPick({ ...state, typed });
    // Any other letter is ignored, so a slip never files the item.
  };

  // ── The capture-phase key handler ────────────────────────────────────────
  const consume = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const subjectForMove = (): string =>
    input.focusedPaneId === "nav" && cursorRow ? cursorRow.id : input.activeItemId;

  const runTabsGroup = (key: string) => {
    setTabsGroupOpen(false);
    const id = input.activeItemId;
    const k = key.toLowerCase();
    if (k === "d") closeTabsBy(id, "one");
    else if (k === "o") closeTabsBy(id, "others");
    else if (k === "r") closeTabsBy(id, "right");
    else if (k === "l") closeTabsBy(id, "left");
    else if (k === "a") closeTabsBy(id, "all");
    else if (k === "p") togglePin(id);
    else if (k === "k") keep(id);
    else if (k === "u") reopen();
    else if (k === "<" || k === ",") setTabs((p) => moveTab(p, id, -1));
    else if (k === ">" || k === ".") setTabs((p) => moveTab(p, id, 1));
    else if (k === "b") setOverflowOpen(true);
  };

  const treeKey = (e: KeyboardEvent): boolean => {
    const k = physicalKey(e);
    const rows = treeRows;
    const idx = Math.max(0, rows.findIndex((r) => r.id === input.navCursorId));
    const row = rows[idx];
    const moveTo = (i: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (r) input.setNavCursorId(r.id);
    };
    const armed = (at: number) => at > 0 && Date.now() - at < SEQUENCE_TIMEOUT_MS;
    // FOCUS.md "Sequential chords": a valid continuation runs; any other
    // unmodified key is consumed so `g` then `x` never trashes.
    if (armed(pendingZ.current)) {
      pendingZ.current = 0;
      if (k === "a" && row) {
        const fid = row.kind === "folder" ? row.id : row.folderId;
        setCollapsed((c) => ({ ...c, [fid]: !c[fid] }));
        if (row.kind === "item") input.setNavCursorId(fid);
      } else if (k === "M") setCollapsed(Object.fromEntries(folders.map((f) => [f.id, true])));
      else if (k === "R") setCollapsed({});
      return true;
    }
    pendingZ.current = 0;
    if (armed(pendingG.current)) {
      pendingG.current = 0;
      if (k === "g") moveTo(0);
      return true;
    }
    pendingG.current = 0;
    if (k === "j" || k === "ArrowDown") return moveTo(idx + 1), true;
    if (k === "k" || k === "ArrowUp") return moveTo(idx - 1), true;
    if (k === "G" || k === "End") return moveTo(rows.length - 1), true;
    if (k === "Home") return moveTo(0), true;
    if (k === "g") {
      if (!e.repeat) pendingG.current = Date.now();
      return true;
    }
    if (k === "z") {
      if (!e.repeat) pendingZ.current = Date.now();
      return true;
    }
    if (!row) return false;
    if (k === "Enter" || k === "l") {
      if (row.kind === "item") {
        // FOCUS.md: `l`/Enter open the session and land in its Prompt.
        open(row.id);
        input.setFocusedPaneId(row.item.kind === "session" ? "prompt" : "pane-1");
      } else if (k === "Enter") setCollapsed((c) => ({ ...c, [row.id]: !c[row.id] }));
      else if (collapsed[row.id]) setCollapsed((c) => ({ ...c, [row.id]: false }));
      else moveTo(idx + 1);
      return true;
    }
    if (k === "h") {
      if (row.kind === "item") input.setNavCursorId(row.folderId);
      else if (!collapsed[row.id]) setCollapsed((c) => ({ ...c, [row.id]: true }));
      else if (parents[row.id]) input.setNavCursorId(parents[row.id]!);
      // A collapsed top-level folder: `h` collapses every folder.
      else setCollapsed(Object.fromEntries(folders.map((f) => [f.id, true])));
      return true;
    }
    if (k === "'") return startMark(), true;
    // ⇧J / ⇧K reorder within the folder — the keyboard twin of dragging a row.
    if ((k === "J" || k === "K") && row.kind === "item") return reorderItem(row.id, k === "J" ? 1 : -1), true;
    const lk = k.toLowerCase();
    if (lk === "m") return startMovePick(row.id), true;
    if (lk === "i" || lk === "r") return startRename(row.id), true;
    if (lk === "x" && row.kind === "item") return requestTrash(row.id), true;
    if (lk === "a") return createIn("session", row.kind === "folder" ? row.id : row.folderId), true;
    if (k === "Z" && row.kind === "folder") {
      setFocusFolderId((f) => (f === row.id ? null : row.id));
      return true;
    }
    if ((lk === "s" || k === ",") && row.kind === "folder") {
      setDialog({ kind: "defaults", folderId: row.id });
      return true;
    }
    return false;
  };

  const trashKey = (e: KeyboardEvent): boolean => {
    const k = physicalKey(e);
    const list = input.trashItems;
    const clamp = (i: number) => Math.max(0, Math.min(list.length - 1, i));
    const gArmed = pendingG.current > 0 && Date.now() - pendingG.current < SEQUENCE_TIMEOUT_MS;
    pendingG.current = 0;
    if (gArmed) {
      if (k === "g") setTrashCursor(0);
      return true;
    }
    if (k === "j" || k === "ArrowDown") return setTrashCursor((c) => clamp(c + 1)), true;
    if (k === "k" || k === "ArrowUp") return setTrashCursor((c) => clamp(c - 1)), true;
    if (k === "G" || k === "End") return setTrashCursor(clamp(list.length - 1)), true;
    if (k === "Home") return setTrashCursor(0), true;
    if (k === "g") {
      if (!e.repeat) pendingG.current = Date.now();
      return true;
    }
    const item = list[clamp(trashCursor)];
    if (!item) return false;
    const lk = k.toLowerCase();
    if (lk === "r" || k === "Enter" || lk === "l") return restore(item), true;
    if (lk === "x") return setDialog({ kind: "purge", item }), true;
    return false;
  };

  const automationsKey = (e: KeyboardEvent): boolean => {
    const k = physicalKey(e);
    const count = input.automationsCount ?? 0;
    const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
    const gArmed = pendingG.current > 0 && Date.now() - pendingG.current < SEQUENCE_TIMEOUT_MS;
    pendingG.current = 0;
    if (gArmed) {
      if (k === "g") setAutomationsCursor(0);
      return true;
    }
    if (k === "j" || k === "ArrowDown") return setAutomationsCursor((c) => clamp(c + 1)), true;
    if (k === "k" || k === "ArrowUp") return setAutomationsCursor((c) => clamp(c - 1)), true;
    if (k === "G" || k === "End") return setAutomationsCursor(clamp(count - 1)), true;
    if (k === "Home") return setAutomationsCursor(0), true;
    if (k === "g") {
      if (!e.repeat) pendingG.current = Date.now();
      return true;
    }
    if (k === "Enter" || k === "l") {
      input.onOpenAutomation?.(clamp(automationsCursor));
      return true;
    }
    return false;
  };

  const handler = (e: KeyboardEvent) => {
    // K-07: the shared IME classifier, never a raw 229 check on chrome.
    if (e.isComposing || imeOwnsKey(e)) return;
    if (menuKeyRef.current) {
      if (menuKeyRef.current(e)) consume(e);
      return;
    }
    if (dialog) {
      // L82: browser/OS chords pass through the sidebar's dialogs untouched
      // (the v4 key audit saw ⌘R/⌘W/⌘C… stopped at the Trash confirm).
      if (isBrowserChord(e)) return;
      const h = dialogKeyRef.current;
      if (h?.(e)) consume(e);
      else e.stopImmediatePropagation(); // the dialog is exclusive; its fields still type
      return;
    }
    if (input.blocked || input.createMenuOpen) return;
    // The sidebar's own layers (Pick scrim, `␣B` group panel) are exclusive
    // for every other router and come first here; browser/OS chords still
    // reach Chrome (C-03).
    if (pick || tabsGroupOpen) {
      if (isBrowserChord(e)) return;
      if (pick) {
        handlePickKey(e, pick);
        consume(e);
        return;
      }
      consume(e);
      if (e.key === "Escape") setTabsGroupOpen(false);
      else if (e.key === "Backspace") {
        setTabsGroupOpen(false);
        input.setLeaderOpen(true);
      } else if (e.key.length === 1) runTabsGroup(e.key);
      return;
    }
    // C-02/R2-04: nothing in the sidebar acts behind any other exclusive layer
    // (theme picker, a hub modal, a Prompt popover, a ChoiceMenu, Resize mode).
    if (exclusiveLayerOpen()) return;
    if (renaming) {
      if (isBrowserChord(e)) return;
      if (e.key === "Enter") {
        commitRename();
        consume(e);
      } else if (e.key === "Escape") {
        setRenaming(null);
        consume(e);
      } else e.stopImmediatePropagation();
      return;
    }
    // R3-08: leader continuations (`␣␣`, `␣R`, `␣O`, …) are dispatched by the
    // hub (SIDEBAR_LEADER_EVENT); the sidebar never shadows the leader here.
    if (input.leaderOpen) return;
    // Sidebar filter field: `↓`/`Enter` return to the list (N3).
    const target = e.target as HTMLElement | null;
    if (isTypingTarget(target)) {
      if (target?.closest("[data-ui-sidebar-pane]") && (e.key === "ArrowDown" || e.key === "Enter")) {
        target.blur();
        input.setFocusedPaneId("nav");
        const first = treeRows.find((r) => r.kind === "item");
        if (first) input.setNavCursorId(first.id);
        consume(e);
      }
      return;
    }
    if (input.focusedPaneId !== "nav" || !input.showSidebar) return;
    if (e.metaKey || e.ctrlKey || e.altKey) {
      // A modified chord cancels a pending sequence and passes through.
      pendingG.current = 0;
      pendingZ.current = 0;
      return;
    }
    const handled =
      input.sidebarView === "trash"
        ? trashKey(e)
        : input.sidebarView === "workspaces"
          ? treeKey(e)
          : automationsKey(e);
    if (handled) consume(e);
  };
  // The hub's leader hands the sidebar's chords over (R3-08, FOCUS.md "Leader").
  const runLeaderChord = (chord: SidebarLeaderChord): boolean => {
    if (input.blocked || input.createMenuOpen || dialog || pick || tabsGroupOpen || renaming) return false;
    switch (chord.kind) {
      case "jump":
        startJump();
        return true;
      case "recent":
        setDialog({ kind: "recent" });
        return true;
      case "previous": {
        const alt = mostRecentOther(new Set([input.activeItemId]));
        if (alt) open(alt);
        return true;
      }
      case "tabs-group":
        setTabsGroupOpen(true);
        return true;
      case "rename":
        startRename(input.focusedPaneId === "nav" && cursorRow ? cursorRow.id : input.activeItemId);
        return true;
      case "step-tab":
        stepTab(chord.dir);
        return true;
      case "nth-tab": {
        // `␣1…␣9`, `␣0` are always the tabs; approvals use `␣A` + a letter (L64).
        const t = liveTabs[chord.index];
        if (t) open(t.id);
        return true;
      }
      case "move":
        startMovePick(subjectForMove());
        return true;
      case "new-folder":
        createIn("folder");
        return true;
      case "fold-all": {
        const anyOpen = folders.some((f) => !collapsed[f.id]);
        setCollapsed(anyOpen ? Object.fromEntries(folders.map((f) => [f.id, true])) : {});
        return true;
      }
    }
  };
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const leaderChordRef = useRef(runLeaderChord);
  leaderChordRef.current = runLeaderChord;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => handlerRef.current(e);
    const onLeader = (e: Event) => {
      const chord = (e as CustomEvent<SidebarLeaderChord>).detail;
      if (chord && leaderChordRef.current(chord)) e.preventDefault();
    };
    window.addEventListener("keydown", listener, true);
    window.addEventListener(SIDEBAR_LEADER_EVENT, onLeader);
    return () => {
      window.removeEventListener("keydown", listener, true);
      window.removeEventListener(SIDEBAR_LEADER_EVENT, onLeader);
    };
  }, []);

  // ── Views for the hub ────────────────────────────────────────────────────
  const tabViews: TopTabView[] = liveTabs.map((t) => {
    const item = allItems.find((i) => i.id === t.id)!;
    return {
      id: t.id,
      title: item.title,
      kind: item.kind,
      pinned: t.pinned,
      preview: t.preview,
      running: item.running,
      tone: item.tone,
      attention: item.badges?.some((b) => b.tone === "warning" || b.tone === "error") ?? false,
    };
  });
  const gapLabels = new Map<number, string>();
  if (pick?.mode === "move") for (const t of pick.targets) if (t.kind === "gap") gapLabels.set(Number(t.ref), t.label);

  const onMenuAction = (id: string, action: TabMenuAction) => {
    if (action === "close") closeTabsBy(id, "one");
    else if (action === "others" || action === "right" || action === "left" || action === "all") closeTabsBy(id, action);
    else if (action === "pin") togglePin(id);
    else if (action === "keep") keep(id);
    else if (action === "reopen") reopen();
    else if (action === "move") startMovePick(id);
    else if (action === "rename") startRename(id);
  };

  const reorderItem = (itemId: string, delta: 1 | -1): void => {
    input.setWorkspaces((prev) =>
      prev.map((w) => {
        const i = w.items.findIndex((it) => it.id === itemId);
        const j = i + delta;
        if (i < 0 || j < 0 || j >= w.items.length) return w;
        const items = [...w.items];
        const [it] = items.splice(i, 1);
        items.splice(j, 0, it!);
        return { ...w, items };
      }),
    );
  };

  const tabStrip = (
    <DesktopTopTabStrip
      tabs={tabViews}
      activeId={input.activeItemId}
      canReopen={closedStack.length > 0}
      groupArmed={tabsGroupOpen || input.leaderOpen}
      onSelect={(id) => open(id)}
      onClose={(id) => closeTabsBy(id, "one")}
      onKeep={keep}
      onMenuAction={onMenuAction}
      onReorder={(id, gap) => setTabs((prev) => placeTabAtGap(prev, id, gap))}
      onDropItem={(itemId, gap) => {
        open(itemId);
        setTabs((prev) => placeTabAtGap(prev, itemId, gap));
      }}
      onOpenGroup={() => setTabsGroupOpen((v) => !v)}
      onVisibleChange={setVisibleTabIds}
      pick={
        pick?.mode === "move"
          ? {
              gapLabels,
              typed: pick.typed,
              movingId: pick.subject?.id,
              onPickGap: (gap: number) => {
                const t = pick.targets.find((x) => x.kind === "gap" && x.ref === String(gap));
                if (t) commitPick(pick, t);
              },
            }
          : undefined
      }
      overflowOpen={overflowOpen}
      onOverflowOpenChange={setOverflowOpen}
      menuKeyRef={menuKeyRef}
    />
  );

  const recentEntries: RecentEntry[] = Object.entries(visits)
    .filter(([id]) => id !== input.activeItemId)
    .sort((a, b) => b[1] - a[1])
    .flatMap(([id, at]) => {
      const found = findItem(folders, id);
      if (!found) return [];
      return [
        {
          id,
          title: found.item.title,
          kindLabel: KIND_LABEL[found.item.kind],
          // The kind is its own column; drop a subtitle that repeats it (`Doc · synced`).
          detail: `${folderPath(found.folderId, folders, parents)} · ${found.item.subtitle.replace(/^(Doc|Draft|Session) · /, "")}`,
          at,
          glyph: itemGlyph(found.item),
        },
      ];
    });

  const activeTab = liveTabs.find((t) => t.id === input.activeItemId);
  const groupEntries = [
    { id: "d", keys: "D", label: "Close tab", disabled: liveTabs.length < 2 },
    { id: "o", keys: "O", label: "Close others (pinned stay)", disabled: liveTabs.length < 2 },
    { id: "r", keys: "R", label: "Close to the right" },
    { id: "l", keys: "L", label: "Close to the left" },
    { id: "a", keys: "A", label: "Close all (pinned and current stay)" },
    { id: "p", keys: "P", label: activeTab?.pinned ? "Unpin" : "Pin" },
    { id: "k", keys: "K", label: "Keep preview tab", disabled: !activeTab?.preview },
    { id: "u", keys: "U", label: "Reopen closed tab", disabled: closedStack.length === 0 },
    { id: "<", keys: "<", label: "Move tab left" },
    { id: ">", keys: ">", label: "Move tab right" },
    { id: "b", keys: "B", label: "All tabs (overflow menu)" },
  ];

  const overlays = (
    <>
      {/* R2-04: every pick mode and the `␣B` panel are exclusive layers for the
          other routers (the stage, the hub); this flow handles them first. */}
      {pick || tabsGroupOpen ? (
        <Box data-ui-exclusive-layer="" data-ui-sidebar-layer={pick ? pick.mode : "tabs-group"} sx={{ display: "contents" }}>
          {pick?.mode === "move" ? <PickScrim holeSelectors={PICK_SCRIM_HOLES} onCancel={cancelPick} /> : null}
          {tabsGroupOpen ? (
            <GroupKeyPanel chord="␣B" title="Tabs" entries={groupEntries} onRun={(id) => runTabsGroup(id)} onClose={() => setTabsGroupOpen(false)} />
          ) : null}
        </Box>
      ) : null}
      {dialog ? (
        <ModalLayer
          zIndex={42}
          onDismiss={() => {
            // Folder defaults guards unsaved edits; its close path decides (L-12).
            if (dialog.kind === "defaults" && defaultsCloseRef.current) defaultsCloseRef.current();
            else setDialog(null);
          }}
        >
          {dialog.kind === "create" ? (
            <DesktopCreateDialog
              initialKind={dialog.createKind}
              folderId={dialog.folderId}
              folders={folders}
              parents={parents}
              folderDefaults={folderDefaults}
              keyRef={dialogKeyRef}
              onCreate={onCreate}
              onClose={() => setDialog(null)}
            />
          ) : dialog.kind === "defaults" ? (
            <DesktopFolderDefaults
              folderId={dialog.folderId}
              folders={folders}
              parents={parents}
              defaults={folderDefaults}
              keyRef={dialogKeyRef}
              requestCloseRef={defaultsCloseRef}
              onSave={(fid, next) => {
                const before = folderDefaults;
                setFolderDefaults((d) => ({ ...d, [fid]: next }));
                setDialog(null);
                input.notifyWithUndo(`Saved defaults for ${folderName(fid)}`, () => setFolderDefaults(before));
              }}
              onClose={() => setDialog(null)}
            />
          ) : dialog.kind === "recent" ? (
            <DesktopRecent
              entries={recentEntries}
              now={now()}
              keyRef={dialogKeyRef}
              onOpen={(id) => {
                setDialog(null);
                const found = findItem(folders, id);
                if (!found) return;
                input.openItem(found.item);
                input.setFocusedPaneId(found.item.kind === "session" ? "prompt" : "pane-1");
              }}
              onClose={() => setDialog(null)}
            />
          ) : dialog.kind === "trash" ? (
            (() => {
              const found = findItem(folders, dialog.id);
              const title = found?.item.title ?? dialog.id;
              const running = Boolean(found?.item.running);
              return (
                <DesktopConfirmModal
                  keyRef={dialogKeyRef}
                  spec={{
                    title: `Move "${title}" to Trash?`,
                    subtitle: found ? folderPath(found.folderId, folders, parents) : undefined,
                    facts: [
                      {
                        label: "Stops",
                        value: running ? "Its running runtime and turn" : "Nothing is running",
                        tone: running ? "warning" : undefined,
                      },
                      { label: "Retention", value: "30 days · restorable (␣S3)", tone: "info" },
                    ],
                    confirmLabel: "Move to Trash",
                    againLabel: "X",
                    matchAgain: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.code === "KeyX",
                  }}
                  onCancel={() => setDialog(null)}
                  onConfirm={() => {
                    setDialog(null);
                    trashItem(dialog.id);
                  }}
                />
              );
            })()
          ) : (
            <PurgeConfirm
              item={dialog.item}
              keyRef={dialogKeyRef}
              onCancel={() => setDialog(null)}
              onConfirm={() => {
                const it = dialog.item;
                setDialog(null);
                input.setTrashItems((prev) => prev.filter((t) => t.id !== it.id));
                input.notifyWithUndo(`Deleted "${it.title}" permanently`);
              }}
            />
          )}
        </ModalLayer>
      ) : null}
    </>
  );

  const sidebarProps = {
    rows: treeRows,
    folders,
    folderParents: parents as FolderParents,
    collapsedIds: collapsed,
    onToggleFold: (id: string) => setCollapsed((c) => ({ ...c, [id]: !c[id] })),
    focusFolderId,
    onFocusFolder: (id: string | null) => setFocusFolderId(id),
    cursorItemId: input.navCursorId,
    pick: pick
      ? {
          mode: pick.mode,
          typed: pick.typed,
          labels: new Map(pick.targets.filter((t) => t.kind === "folder" || t.kind === "row").map((t) => [t.ref, t.label])),
          movingId: pick.subject?.id,
          subjectTitle: pick.subject?.title,
          topLevelLabel: pick.targets.find((t) => t.kind === "top")?.label,
          gapCount: pick.targets.filter((t) => t.kind === "gap").length,
        }
      : undefined,
    renaming: renaming
      ? { id: renaming.id, value: renaming.value, onChange: (v: string) => setRenaming((r) => (r ? { ...r, value: v } : r)), onCommit: commitRename, onCancel: () => setRenaming(null) }
      : undefined,
    revealId,
    trashCursor,
    onTrashCursor: setTrashCursor,
    automationsCursor,
    onAutomationsCursor: setAutomationsCursor,
    onSelectItem: (item: WorkspaceItem) => {
      input.setNavCursorId(item.id);
      input.openItem(item);
    },
    onSelectFolder: (id: string) => {
      input.setNavCursorId(id);
      input.setFocusedPaneId("nav");
    },
    onPickTarget: (ref: string) => {
      if (ref === "__cancel__") return cancelPick();
      const t = pick?.targets.find((x) => x.ref === ref);
      if (pick && t) commitPick(pick, t);
    },
    onCreateIn: createIn,
    onOpenFolderDefaults: (id: string) => setDialog({ kind: "defaults", folderId: id }),
    onRename: startRename,
    onMove: startMovePick,
    onTrash: requestTrash,
    onRestoreTrashItem: restore,
    onPurgeTrashItem: (item: TrashItemFixture) => setDialog({ kind: "purge", item }),
    folderBindings: Object.fromEntries(
      folders.map((f) => [f.id, folderDefaults[f.id]?.project ? "bound" : undefined]),
    ) as Record<string, string | undefined>,
  };

  return {
    tabStrip,
    overlays,
    sidebarProps,
    tokens,
    // Which-key clicks for the sidebar-owned groups (`␣B`, `␣BB`).
    openTabsGroup: () => setTabsGroupOpen(true),
    openTabsOverflow: () => setOverflowOpen(true),
  };
}

function PurgeConfirm({
  item,
  keyRef,
  onCancel,
  onConfirm,
}: {
  item: TrashItemFixture;
  keyRef: React.MutableRefObject<DesktopKeyHandler | null>;
  onCancel: () => void;
  onConfirm: () => void;
}): React.JSX.Element {
  return (
    <DesktopConfirmModal
      keyRef={keyRef}
      spec={{
        title: "Delete permanently?",
        subtitle: item.title,
        facts: [
          { label: "Removed from", value: item.originalWorkspaceName },
          { label: "Transcript and files", value: "Cannot be restored", tone: "error" },
        ],
        confirmLabel: "Delete",
        againLabel: "X",
        matchAgain: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.code === "KeyX",
      }}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
