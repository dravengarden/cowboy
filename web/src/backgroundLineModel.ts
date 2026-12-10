import { terminalGroup } from "./subagents";
import { type TaskSummary, canAcknowledge } from "./backgroundTaskSummaries";
import { ackKey, ackMarker, failureRequiresHuman } from "./backgroundTaskAcknowledgements";
import {
  backgroundWorkItem,
  isTerminalWork,
  type BackgroundWorkItem,
  workTier,
} from "./backgroundWorkModel";

export const BACKGROUND_RECENT_MS = 10 * 60_000;

export type LineItem =
  | { kind: "attention" | "running" | "recent"; work: BackgroundWorkItem; task: TaskSummary }
  | { kind: "tally"; done: number; failed: number; acknowledged: number };

export function backgroundLineItems(
  tasks: readonly TaskSummary[],
  now: number,
  acknowledged: (key: string, marker: string) => boolean,
): LineItem[] {
  const attention: LineItem[] = [];
  const running: LineItem[] = [];
  const recent: LineItem[] = [];
  const tally = { kind: "tally" as const, done: 0, failed: 0, acknowledged: 0 };
  for (const task of tasks) {
    if (task.group === "unavailable") continue;
    const work = backgroundWorkItem(task);
    if (
      task.acknowledgedBlocker ||
      ((canAcknowledge(task) || (terminalGroup(task.group) && failureRequiresHuman(task))) &&
        acknowledged(ackKey(task), ackMarker(task)))
    ) {
      tally.acknowledged++;
    } else if (work.status === "needs_you") {
      attention.push({ kind: "attention", work, task });
    } else if (work.status === "running" || work.status === "queued") {
      running.push({ kind: "running", work, task });
    } else if (isTerminalWork(work)) {
      if (work.status === "done") tally.done++;
      else if (work.status === "failed") tally.failed++;
      const finished = work.finishedAtMs;
      if (finished !== undefined && now - finished < BACKGROUND_RECENT_MS)
        recent.push({ kind: "recent", work, task });
    }
  }
  const time = (item: LineItem) =>
    "work" in item ? (item.work.startedAtMs ?? item.work.sortAt) : 0;
  const attentionTime = (item: LineItem) =>
    "work" in item ? (item.task.watch?.attentionSince ?? item.work.finishedAtMs ?? time(item)) : 0;
  const tier = (item: LineItem) => ("work" in item && workTier(item.work) === "agent" ? 0 : 1);
  attention.sort((a, b) => attentionTime(a) - attentionTime(b));
  running.sort((a, b) => tier(a) - tier(b) || time(a) - time(b));
  recent.sort(
    (a, b) =>
      ("work" in b ? (b.work.finishedAtMs ?? 0) : 0) -
      ("work" in a ? (a.work.finishedAtMs ?? 0) : 0),
  );
  const items = [...attention, ...running, ...recent.slice(0, 1)];
  if (items.length && (tally.done || tally.failed || tally.acknowledged)) items.push(tally);
  return items;
}

export function compactLineTime(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  return minutes >= 1440
    ? Math.floor(minutes / 1440) + "d"
    : minutes >= 60
      ? Math.floor(minutes / 60) + "h"
      : minutes + "m";
}

export function overflowLabel(items: readonly LineItem[]): string {
  const count = (kind: LineItem["kind"]) => items.filter((item) => item.kind === kind).length;
  return [
    "+" + items.length,
    count("attention") && "⚠" + count("attention"),
    count("running") && "⟳" + count("running"),
    count("recent") && "✓" + count("recent"),
    "▸",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Widths are read in one batch from an inert measurement row. */
export function fitBackgroundLine(
  widths: readonly number[],
  overflowWidths: readonly number[],
  width: number,
  cap: number,
  gap: number,
): number {
  let line = 1;
  let used = 0;
  let best = 0;
  for (let shown = 0; shown <= widths.length; shown++) {
    if (shown === widths.length) return shown;
    const overflow = Math.min(overflowWidths[shown] ?? width, width);
    if (line < cap || !used || used + gap + overflow <= width + 0.01) best = shown;
    const next = Math.min(widths[shown]!, width);
    if (used && used + gap + next > width + 0.01) {
      line++;
      used = 0;
    }
    if (line > cap) break;
    used += (used ? gap : 0) + next;
  }
  return best;
}
