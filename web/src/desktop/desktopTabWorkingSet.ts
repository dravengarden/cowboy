import { waitingBackgroundTasks } from "../backgroundActivity";
// The Desktop top strip has at most nine visible working-set slots. Overflow
// retains open tabs; changing the current item must not renumber its peers.

import type { SessionMeta } from "../protocol";

export const MAX_VISIBLE_DESKTOP_TABS = 9;
export const DESKTOP_TAB_HALF_LIFE_MS = 4 * 60 * 60 * 1000;

export interface DesktopTabFrecency {
  readonly score: number;
  readonly lastAt: number;
}

export interface WorkingSetTabLike {
  readonly key: string;
  readonly pinned: boolean;
  readonly preview?: boolean;
  readonly activeWork?: boolean;
  readonly frecency?: DesktopTabFrecency;
}

export interface DesktopTabWorkingSet<T extends WorkingSetTabLike> {
  readonly visible: readonly T[];
  readonly overflow: readonly T[];
}

/** The last committed strip and the underlying tab order (which may include
 * overflow). Only an explicit reorder should replace the strip's slot order. */
export interface DesktopTabSlots {
  readonly visibleKeys: readonly string[];
  readonly itemKeys: readonly string[];
}

export function desktopTabFrecencyScore(
  visit: DesktopTabFrecency | undefined,
  now: number,
): number {
  return visit
    ? visit.score * 2 ** (-Math.max(0, now - visit.lastAt) / DESKTOP_TAB_HALF_LIFE_MS)
    : 0;
}

export function recordDesktopTabVisit(
  previous: DesktopTabFrecency | undefined,
  now: number,
): DesktopTabFrecency {
  return { score: desktopTabFrecencyScore(previous, now) + 1, lastAt: now };
}

/** "running" alone means the agent is ready, not that it is doing work. */
export function sessionHasDesktopTabWork(
  session:
    | Pick<
        SessionMeta,
        "status" | "background_tasks" | "passive_background_tasks" | "awaiting" | "attention" | "closing" | "trashed_at_ms"
      >
    | undefined,
): boolean {
  if (!session || session.closing || session.trashed_at_ms !== undefined) return false;
  return (
    session.status === "busy" ||
    session.status === "starting" ||
    waitingBackgroundTasks(session.background_tasks, session.passive_background_tasks) > 0 ||
    (session.awaiting?.delegations ?? 0) > 0 ||
    (session.attention?.approvals ?? 0) > 0 ||
    (session.attention?.questions ?? 0) > 0 ||
    (session.attention?.other ?? 0) > 0
  );
}

/** Resolve the actual sidebar row, not the immediate provenance parent. */
export function desktopRootKey(key: string, parents: ReadonlyMap<string, string>): string {
  if (key.startsWith("draft:") || key.startsWith("pinned_doc:")) return key;
  const seen = new Set<string>();
  let root = key;
  while (parents.has(root)) {
    if (seen.has(root)) return key;
    seen.add(root);
    root = parents.get(root)!;
  }
  return root;
}

/** A folded child protects its containing tab, never a separate slot. */
export function desktopActiveWorkRoots(
  sessions: readonly SessionMeta[],
  parents: ReadonlyMap<string, string>,
): Set<string> {
  return new Set(sessions.filter(sessionHasDesktopTabWork).map((session) => desktopRootKey(session.id, parents)));
}

type TabRank = (a: WorkingSetTabLike, b: WorkingSetTabLike) => number;

/** Highest frecency first; legacy tabs and tied scores keep their MRU order. */
function frecencyRank(visits: readonly string[], now: number): TabRank {
  const ranks = new Map(visits.map((key, index) => [key, index]));
  return (a, b) =>
    desktopTabFrecencyScore(b.frecency, now) - desktopTabFrecencyScore(a.frecency, now) ||
    (ranks.get(a.key) ?? visits.length) - (ranks.get(b.key) ?? visits.length);
}

function protection(tab: WorkingSetTabLike): number {
  return tab.pinned ? 2 : tab.activeWork ? 1 : 0;
}

function retentionRank(rank: TabRank): TabRank {
  return (a, b) => protection(b) - protection(a) || rank(a, b);
}

/** The hard open-tab limit may close the coldest unpinned tab, but never the
 * current item. Work yields only if there is no idle candidate. */
export function coldestDesktopTab<T extends WorkingSetTabLike>(
  items: readonly T[],
  currentKey: string | null,
  visits: readonly string[],
  now: number,
): T | undefined {
  const rank = retentionRank(frecencyRank(visits, now));
  let coldest: T | undefined;
  for (const item of items) {
    if (item.pinned || item.key === currentKey) continue;
    if (!coldest || rank(item, coldest) > 0) coldest = item;
  }
  return coldest;
}

/** Required tabs are chosen before idle promotions. Pinned tabs retain their
 * left-to-right order; if work alone exceeds capacity, prefer work already
 * visible rather than constantly trading one working tab for another. */
function requiredTabs<T extends WorkingSetTabLike>(
  items: readonly T[],
  ranked: readonly T[],
  currentKey: string | null,
  previous: DesktopTabSlots | undefined,
  limit: number,
): T[] {
  const existing = new Set(previous?.itemKeys);
  const visible = new Set(previous?.visibleKeys);
  const current = items.filter((item) => item.key === currentKey);
  const pinned = items.filter((item) => item.pinned && item.key !== currentKey);
  const working = ranked
    .filter((item) => item.activeWork && !item.pinned && item.key !== currentKey)
    .sort((a, b) => Number(visible.has(b.key)) - Number(visible.has(a.key)));
  const newKept = previous
    ? ranked.filter(
        (item) =>
          !existing.has(item.key) &&
          item.key !== currentKey &&
          !item.pinned &&
          !item.activeWork &&
          item.preview !== true,
      )
    : [];
  return [...current, ...pinned, ...working, ...newKept].slice(0, limit);
}

function weakestSlot<T extends WorkingSetTabLike>(
  slots: readonly (T | undefined)[],
  required: ReadonlySet<string>,
  rank: TabRank,
): number {
  let weakest = -1;
  for (const [index, item] of slots.entries()) {
    if (!item) return index;
    if (required.has(item.key)) continue;
    const incumbent = slots[weakest];
    if (!incumbent || rank(item, incumbent) >= 0) weakest = index;
  }
  return weakest;
}

function reconcileSlots<T extends WorkingSetTabLike>(
  items: readonly T[],
  ranked: readonly T[],
  required: readonly T[],
  previousKeys: readonly string[],
  rank: TabRank,
  limit: number,
): T[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const slots = previousKeys.map((key) => byKey.get(key));
  const requiredKeys = new Set(required.map((item) => item.key));

  while (slots.length > limit) {
    slots.splice(weakestSlot(slots, requiredKeys, rank), 1);
  }
  while (slots.length < limit) slots.push(undefined);

  const chosen = new Set(slots.flatMap((item) => (item ? [item.key] : [])));
  for (const item of required) {
    if (chosen.has(item.key)) continue;
    // An unused slot or the coldest non-required occupant yields in place.
    const at = weakestSlot(slots, requiredKeys, rank);
    const evicted = slots[at];
    if (evicted) chosen.delete(evicted.key);
    slots[at] = item;
    chosen.add(item.key);
  }
  for (const item of ranked) {
    if (chosen.has(item.key)) continue;
    const at = slots.indexOf(undefined);
    if (at === -1) break;
    slots[at] = item;
    chosen.add(item.key);
  }
  return slots.filter((item): item is T => item !== undefined);
}

/** Additions and removals aren't reorders; compare the relative order of
 * surviving keys so deliberate drag/move operations still take effect. */
function orderChanged<T extends WorkingSetTabLike>(
  items: readonly T[],
  previousKeys: readonly string[],
): boolean {
  const current = new Set(items.map((item) => item.key));
  const previous = new Set(previousKeys);
  const survivors = previousKeys.filter((key) => current.has(key));
  return items
    .filter((item) => previous.has(item.key))
    .some((item, index) => item.key !== survivors[index]);
}

export function partitionDesktopTabWorkingSet<T extends WorkingSetTabLike>(
  items: readonly T[],
  currentKey: string | null,
  visits: readonly string[],
  limit = MAX_VISIBLE_DESKTOP_TABS,
  previous?: DesktopTabSlots,
  now = Date.now(),
): DesktopTabWorkingSet<T> {
  limit = Math.max(0, Math.floor(limit));
  if (items.length <= limit) return { visible: items, overflow: [] };
  // A not-yet-hydrated strip has no numbered positions to preserve.
  if (previous?.visibleKeys.length === 0) previous = undefined;
  const rank = frecencyRank(visits, now);
  const positions = new Map(items.map((item, index) => [item.key, index]));
  const anchor = positions.get(currentKey ?? "") ?? 0;
  const distance = (item: T) => Math.abs((positions.get(item.key) ?? 0) - anchor);
  const ranked = [...items].sort((a, b) => rank(a, b) || distance(a) - distance(b));
  const required = requiredTabs(items, ranked, currentKey, previous, limit);
  const slots = reconcileSlots(
    items,
    ranked,
    required,
    previous?.visibleKeys ?? [],
    retentionRank(rank),
    limit,
  );
  const chosen = new Set(slots.map((item) => item.key));
  const ordered =
    !previous || orderChanged(items, previous.itemKeys)
      ? items.filter((item) => chosen.has(item.key))
      : slots;
  const visible = [
    ...items.filter((item) => item.pinned && chosen.has(item.key)),
    ...ordered.filter((item) => !item.pinned),
  ];
  const overflow = items.filter((item) => !chosen.has(item.key)).sort(rank);
  return { visible, overflow };
}
