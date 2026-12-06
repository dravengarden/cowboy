/**
 * Pure model for the v4 sidebar tree, top tabs, pick labels and Create
 * defaults. No React here, so every flow shares one definition of order.
 */
import type { DemoProviderId } from "../../fixtures/providerFacts";
import {
  SIDEBAR_GLOBAL_DEFAULTS,
  SIDEBAR_PROJECTS,
  type SidebarFolderDefaultKey,
  type SidebarFolderDefaults,
  type SidebarMachineId,
  type SidebarResolvedDefaults,
} from "../../runtime/sidebarFlowFixtures";
import type { WorkspaceGroup, WorkspaceItem } from "./cockpitFixtures";

// ─── Folder tree ────────────────────────────────────────────────────────────

export type FolderParents = Readonly<Record<string, string | undefined>>;

export interface FolderNode {
  readonly folder: WorkspaceGroup;
  readonly depth: number;
  readonly parentId: string | undefined;
}

/** Folders in tree order (parents before children, array order among siblings). */
export function folderTreeOrder(
  folders: readonly WorkspaceGroup[],
  parents: FolderParents,
): FolderNode[] {
  const ids = new Set(folders.map((f) => f.id));
  const parentOf = (id: string) => {
    const p = parents[id];
    return p && ids.has(p) ? p : undefined;
  };
  const out: FolderNode[] = [];
  const walk = (parentId: string | undefined, depth: number) => {
    for (const folder of folders) {
      if (parentOf(folder.id) !== parentId) continue;
      out.push({ folder, depth, parentId });
      walk(folder.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

export function folderAncestors(id: string, parents: FolderParents): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let cur = parents[id];
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    cur = parents[cur];
  }
  return out;
}

export function folderDescendants(id: string, parents: FolderParents): Set<string> {
  const out = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const [child, parent] of Object.entries(parents)) {
      if (!parent || out.has(child)) continue;
      if (parent === id || out.has(parent)) {
        out.add(child);
        grew = true;
      }
    }
  }
  return out;
}

/** `Cardea › Release v3` */
export function folderPath(
  id: string,
  folders: readonly WorkspaceGroup[],
  parents: FolderParents,
): string {
  const name = (fid: string) => folders.find((f) => f.id === fid)?.name ?? fid;
  return [...folderAncestors(id, parents).reverse(), id].map(name).join(" › ");
}

export type SidebarRow =
  | { readonly kind: "folder"; readonly id: string; readonly node: FolderNode }
  | {
      readonly kind: "item";
      readonly id: string;
      readonly item: WorkspaceItem;
      readonly folderId: string;
      readonly depth: number;
    };

/**
 * The flat displayed order: each folder, then its subfolders, then its items
 * (file-manager order). `collapsed` hides a folder's contents; `expandAll`
 * ignores folds (pick modes); `foldersOnly` drops items except `keepItemId`.
 */
export function sidebarRows(
  folders: readonly WorkspaceGroup[],
  parents: FolderParents,
  collapsed: Readonly<Record<string, boolean>>,
  options: { expandAll?: boolean; foldersOnly?: boolean; keepItemId?: string | undefined } = {},
): SidebarRow[] {
  const ids = new Set(folders.map((f) => f.id));
  const parentOf = (id: string) => {
    const p = parents[id];
    return p && ids.has(p) ? p : undefined;
  };
  const out: SidebarRow[] = [];
  const walk = (parentId: string | undefined, depth: number) => {
    for (const folder of folders) {
      if (parentOf(folder.id) !== parentId) continue;
      out.push({ kind: "folder", id: folder.id, node: { folder, depth, parentId } });
      if (!options.expandAll && collapsed[folder.id]) continue;
      walk(folder.id, depth + 1);
      for (const item of folder.items) {
        if (options.foldersOnly && item.id !== options.keepItemId) continue;
        out.push({ kind: "item", id: item.id, item, folderId: folder.id, depth: depth + 1 });
      }
    }
  };
  walk(undefined, 0);
  return out;
}

/** Folder a row belongs to (a folder row is its own folder). */
export function rowFolderId(row: SidebarRow): string {
  return row.kind === "folder" ? row.id : row.folderId;
}

export function findItem(
  folders: readonly WorkspaceGroup[],
  id: string,
): { item: WorkspaceItem; folderId: string } | undefined {
  for (const f of folders) {
    const item = f.items.find((i) => i.id === id);
    if (item) return { item, folderId: f.id };
  }
  return undefined;
}

// ─── Top tabs ───────────────────────────────────────────────────────────────

export interface TopTab {
  readonly id: string;
  readonly pinned: boolean;
  /** The one browsing tab (italic); the next item opened replaces it. */
  readonly preview: boolean;
}

export type TabCloseScope = "one" | "others" | "right" | "left" | "all";

/** Pinned tabs always lead. */
export function normalizeTabs(tabs: readonly TopTab[]): TopTab[] {
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
}

/**
 * Close per FOCUS.md "Tabs": pinned tabs survive every bulk close; `all`
 * closes the current item too unless it is the last tab; the last tab
 * never closes.
 */
export function closeTabs(
  tabs: readonly TopTab[],
  currentId: string,
  scope: TabCloseScope,
): { next: TopTab[]; closed: TopTab[] } {
  const idx = tabs.findIndex((t) => t.id === currentId);
  // Right/left of a tab that is not in the strip: nothing to close (L-14).
  if (idx < 0 && (scope === "right" || scope === "left" || scope === "one")) {
    return { next: [...tabs], closed: [] };
  }
  const keep = (t: TopTab, i: number): boolean => {
    if (scope === "one") return t.id !== currentId;
    if (t.pinned) return true;
    // `␣BA` closes all of them, the current one too (FOCUS.md "Tabs");
    // `␣BO` keeps the current one.
    if (scope === "all") return false;
    if (t.id === currentId) return true;
    if (scope === "others") return false;
    if (scope === "right") return i < idx;
    return i > idx;
  };
  let next = tabs.filter(keep);
  // The last tab never closes: `all` with nothing pinned keeps the current one.
  if (next.length === 0 && scope === "all") {
    const current = tabs[idx];
    next = current ? [current] : [];
  }
  if (next.length === 0) return { next: [...tabs], closed: [] };
  const kept = new Set(next.map((t) => t.id));
  return { next, closed: tabs.filter((t) => !kept.has(t.id)) };
}

export function moveTab(tabs: readonly TopTab[], id: string, dir: -1 | 1): TopTab[] {
  const idx = tabs.findIndex((t) => t.id === id);
  const tab = tabs[idx];
  const swap = tabs[idx + dir];
  if (!tab || !swap || swap.pinned !== tab.pinned) return [...tabs];
  const next = [...tabs];
  next[idx] = swap;
  next[idx + dir] = { ...tab, preview: false };
  return next;
}

/** Insert or move `id` to gap `gap` (0 = before the first tab). Keeps it. */
export function placeTabAtGap(tabs: readonly TopTab[], id: string, gap: number): TopTab[] {
  const existing = tabs.find((t) => t.id === id);
  const without = tabs.filter((t) => t.id !== id);
  const oldIdx = tabs.findIndex((t) => t.id === id);
  const at = oldIdx >= 0 && oldIdx < gap ? gap - 1 : gap;
  const tab: TopTab = { id, pinned: existing?.pinned ?? false, preview: false };
  const next = [...without];
  next.splice(Math.max(0, Math.min(next.length, at)), 0, tab);
  return normalizeTabs(next);
}

/**
 * Valid drop gaps for `id`: gaps inside its own group (pinned or unpinned),
 * minus the two no-op gaps beside its current tab.
 */
export function tabDropGaps(tabs: readonly TopTab[], id: string): number[] {
  const self = tabs.find((t) => t.id === id);
  const pinned = self?.pinned ?? false;
  const first = pinned ? 0 : tabs.filter((t) => t.pinned).length;
  const last = pinned ? tabs.filter((t) => t.pinned).length : tabs.length;
  const idx = tabs.findIndex((t) => t.id === id);
  const gaps: number[] = [];
  for (let g = first; g <= last; g += 1) {
    if (idx >= 0 && (g === idx || g === idx + 1)) continue;
    gaps.push(g);
  }
  return gaps;
}

// ─── Create defaults chain ──────────────────────────────────────────────────

export type DefaultSource =
  | { readonly kind: "folder"; readonly folderId: string }
  | { readonly kind: "inherited"; readonly folderId: string }
  | { readonly kind: "global" }
  | { readonly kind: "derived"; readonly reason: string }
  | { readonly kind: "chosen" };

export interface ResolvedCreateDefaults {
  readonly values: SidebarResolvedDefaults;
  readonly sources: Record<SidebarFolderDefaultKey, DefaultSource>;
}

/**
 * Production's resolver walks the folder and its ancestors (nearest wins),
 * then the global default; a preset or account that does not belong to the
 * resolved provider falls back to that provider's own default.
 */
export function resolveFolderDefaults(
  folderId: string | undefined,
  parents: FolderParents,
  defaults: Readonly<Record<string, SidebarFolderDefaults>>,
  providerAccount: (provider: DemoProviderId) => string,
  providerDefaultPreset: (provider: DemoProviderId) => string,
  presetBelongs: (provider: DemoProviderId, presetId: string) => boolean,
): ResolvedCreateDefaults {
  const chain = folderId ? [folderId, ...folderAncestors(folderId, parents)] : [];
  const keys = Object.keys(SIDEBAR_GLOBAL_DEFAULTS) as SidebarFolderDefaultKey[];
  const values: Record<string, string> = {};
  const sources = {} as Record<SidebarFolderDefaultKey, DefaultSource>;
  for (const key of keys) {
    const owner = chain.find((id) => defaults[id]?.[key] !== undefined);
    if (owner) {
      values[key] = defaults[owner]![key]!;
      sources[key] =
        owner === folderId ? { kind: "folder", folderId: owner } : { kind: "inherited", folderId: owner };
    } else {
      values[key] = SIDEBAR_GLOBAL_DEFAULTS[key];
      sources[key] = { kind: "global" };
    }
  }
  const provider = values.provider as DemoProviderId;
  if (!presetBelongs(provider, values.preset!)) {
    values.preset = providerDefaultPreset(provider);
    sources.preset = { kind: "derived", reason: "Agent default" };
  }
  if (values.account && !values.account.includes(accountFamily(provider))) {
    values.account = providerAccount(provider);
    sources.account = { kind: "derived", reason: "Agent's default account" };
  }
  const project = SIDEBAR_PROJECTS.find((p) => p.id === values.project);
  if (project && !project.machines.includes(values.machine as SidebarMachineId)) {
    values.machine = project.machines[0]!;
    sources.machine = { kind: "derived", reason: "Where the project lives" };
  }
  return { values: values as unknown as SidebarResolvedDefaults, sources };
}

/** Account ids encode their provider family (`acc-claude-max`). */
function accountFamily(provider: DemoProviderId): string {
  return provider === "claude-code"
    ? "claude"
    : provider === "antigravity"
      ? "agy"
      : provider === "deepseek-harness"
        ? "deepseek"
        : provider;
}

export function sourceLabel(
  source: DefaultSource,
  folderName: (id: string) => string,
): string {
  if (source.kind === "folder") return "This folder";
  if (source.kind === "inherited") return `Inherited from ${folderName(source.folderId)}`;
  if (source.kind === "derived") return source.reason;
  if (source.kind === "chosen") return "Changed here";
  return "Global default";
}
