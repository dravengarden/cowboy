export type CompanionTab = "plan" | "queued" | "draft";
export type PendingCompanionTab = Exclude<CompanionTab, "plan">;
export type PromptWorkbenchMode = "compose" | "browse" | "edit";

export function promptWorkbenchMode(
  tab: CompanionTab | null,
  editing: boolean,
): PromptWorkbenchMode {
  return editing ? "edit" : tab === null ? "compose" : "browse";
}

export interface CompanionReturnPoint {
  tab: PendingCompanionTab;
  rowId: string;
  rowCmid?: string;
  order: readonly string[];
  scrollTop: number;
}

/** Prefer the edited row. If it has disappeared, prefer its next surviving
 * neighbor in the original display order (then its previous neighbor).
 * New rows are a last resort at the old index, not an unrelated first row. */
export function companionReturnRow(
  point: CompanionReturnPoint,
  liveOrder: readonly string[],
): string | null {
  const live = new Set(liveOrder);
  if (live.has(point.rowId)) return point.rowId;
  const index = Math.max(0, point.order.indexOf(point.rowId));
  for (let distance = 1; distance < point.order.length; distance += 1) {
    const next = point.order[index + distance];
    if (next !== undefined && live.has(next)) return next;
    const previous = point.order[index - distance];
    if (previous !== undefined && live.has(previous)) return previous;
  }
  return liveOrder[Math.min(index, liveOrder.length - 1)] ?? null;
}

function pendingRegion(root: ParentNode | null, tab: PendingCompanionTab) {
  return root?.querySelector<HTMLElement>(`[data-desktop-region="prompt.${tab}"]`) ?? null;
}

function pendingRows(region: ParentNode | null): HTMLElement[] {
  return Array.from(region?.querySelectorAll<HTMLElement>("[data-desktop-item]") ?? []);
}

export function captureCompanionReturn(
  root: ParentNode | null,
  tab: PendingCompanionTab,
  rowId: string,
  rowCmid?: string,
): CompanionReturnPoint {
  const region = pendingRegion(root, tab);
  return {
    tab,
    rowId,
    ...(rowCmid && { rowCmid }),
    order: pendingRows(region).map((row) => row.dataset.desktopItem!),
    scrollTop: region?.querySelector("[data-desktop-pending-list]")?.scrollTop ?? 0,
  };
}

/** Called after the layout has made the originating list visible again. Focus
 * the exact row directly so the generic preferred-item focus cannot expand
 * and scroll an unrelated row first. The workspace's normal focusin owner
 * records the focused region. */
export function restoreCompanionReturn(
  root: ParentNode | null,
  point: CompanionReturnPoint,
  materializedId?: string,
): string | null {
  const region = pendingRegion(root, point.tab);
  const rows = pendingRows(region);
  const order = rows.map((row) => row.dataset.desktopItem!);
  const id =
    materializedId && order.includes(materializedId)
      ? materializedId
      : companionReturnRow(point, order);
  const target = rows.find((row) => row.dataset.desktopItem === id);
  if (!target) return null;
  const list = region?.querySelector("[data-desktop-pending-list]");
  if (list) list.scrollTop = point.scrollTop;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
  return id;
}
