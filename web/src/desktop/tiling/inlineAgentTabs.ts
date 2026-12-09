import type { StageAgent } from "./agentsModel";

function rank(row: StageAgent): number {
  if (row.section === "needs") return 0;
  if (row.section !== "running") return 3;
  return row.task?.unified?.source === "direct_native_observed" && row.task.unified.kind === "tool"
    ? 2
    : 1;
}

/**
 * Compute how many unpinned Agents rows can expand inline in DesktopWorkTabStrip.
 * Explicit open work tabs (`otherTabCount`) reserve space first, so expanded
 * agent tabs carry lower priority and fold back into the Agents trigger first
 * whenever space runs low or additional work tabs open.
 */
export function computeInlineAgentLimit({
  stripWidth,
  otherTabCount,
  otherTabFloor,
  fold,
}: {
  stripWidth: number;
  otherTabCount: number;
  otherTabFloor: number;
  fold: "none" | "secondary" | "all";
}): number {
  if (!Number.isFinite(stripWidth) || stripWidth <= 0) return 0;
  const otherTabsBudget =
    otherTabCount <= 0
      ? 0
      : Math.min(otherTabCount * 140, Math.max(otherTabFloor, Math.floor(stripWidth * 0.52)));
  const trailingBudget = fold === "all" ? 96 : fold === "secondary" ? 132 : 168;
  const fixedBudget = 100 /* badge + Main label, glyph and keycap */ + 104 /* Agents trigger */ + trailingBudget;
  const available = stripWidth - fixedBudget - otherTabsBudget;
  if (available < 116) return 0;
  return Math.min(8, Math.floor(available / 122));
}

/**
 * Select the highest-priority unpinned agents to expand inline in the work tab
 * strip (working or live waits first, then finished history — completed and
 * failed equally in recency order; selected agent first within its rank),
 * returning both the inline tabs and the count remaining inside the Agents
 * dropdown.
 */
export function selectInlineAgentRows({
  rows,
  pinnedKeys,
  activeKey,
  maxInline,
}: {
  rows: readonly StageAgent[];
  pinnedKeys: ReadonlySet<string>;
  activeKey: string | null;
  maxInline: number;
}): { inline: StageAgent[]; foldedCount: number } {
  const unpinned = rows.filter((row) => !pinnedKeys.has(row.key));
  const limit = Math.max(0, maxInline);
  if (limit === 0 || unpinned.length === 0) {
    return { inline: [], foldedCount: unpinned.length };
  }
  const prioritized = [...unpinned].sort((a, b) => {
    const priority = rank(a) - rank(b);
    if (priority !== 0) return priority;
    const aActive = a.key === activeKey ? 0 : 1;
    const bActive = b.key === activeKey ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return 0;
  });
  const inline = prioritized.slice(0, limit);
  return { inline, foldedCount: Math.max(0, unpinned.length - inline.length) };
}

export function summarizeFoldedAgents(
  rows: readonly StageAgent[],
  inline: readonly StageAgent[],
  pinnedKeys: ReadonlySet<string>,
) {
  const inlineKeys = new Set(inline.map((row) => row.key));
  const counts = { running: 0, needs: 0, failed: 0, done: 0 };
  for (const row of rows) {
    if (!inlineKeys.has(row.key) && !pinnedKeys.has(row.key)) counts[row.section]++;
  }
  const live = counts.running + counts.needs;
  const history = counts.done + counts.failed;
  const detail = [
    [counts.running, "running"],
    [counts.needs, "needs you"],
    [counts.failed, "failed"],
    [counts.done, "completed"],
  ]
    .filter(([count]) => count !== 0)
    .map(([count, label]) => `${count} ${label}`)
    .join(" · ");
  return {
    live,
    detail,
    text: live ? String(live) : history ? String(history) : undefined,
  };
}
