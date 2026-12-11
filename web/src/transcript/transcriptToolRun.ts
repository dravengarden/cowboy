import type { RenderItem } from "../derive";
import { toolRowPresentation, toolWallSeconds } from "../tools/rowSummary";

export interface ToolRunInputs {
  group: readonly RenderItem[];
  desktop: boolean;
  openTool: (key: string) => void;
  selectedToolKey: string | null;
  locatedToolKey: string | null;
  streamingRowKey: string | null;
}

// Only the run containing a changed key should invalidate its wrapper.
// Tool rows do not read the session status, provider, task or fork state.
export function toolRunInputs(
  group: readonly RenderItem[],
  desktop: boolean,
  openTool: (key: string) => void,
  selectedToolKey: string | null,
  locatedToolKey: string | null,
  streamingRowKey: string | null,
): ToolRunInputs {
  const inRun = (key: string | null) =>
    key !== null && group.some((item) => item.key === key) ? key : null;
  return {
    group,
    desktop,
    openTool,
    selectedToolKey: inRun(selectedToolKey),
    locatedToolKey: inRun(locatedToolKey),
    streamingRowKey: inRun(streamingRowKey),
  };
}

// groupToolRuns produces new arrays; derive preserves unchanged RenderItems.
// Compare the ordered member identities, not just the first key or status.
export function sameToolRun(previous: ToolRunInputs, next: ToolRunInputs): boolean {
  return (
    previous.desktop === next.desktop &&
    previous.openTool === next.openTool &&
    previous.selectedToolKey === next.selectedToolKey &&
    previous.locatedToolKey === next.locatedToolKey &&
    previous.streamingRowKey === next.streamingRowKey &&
    previous.group.length === next.group.length &&
    previous.group.every((item, index) => item === next.group[index])
  );
}

// Keep the existing mixed-tool Paper and its canonical row frames. Same-tool
// groups are *presentation*, not new transcript entities, focus targets or
// recycler siblings; the heading belongs to the first chronological child.
type Tool = Extract<RenderItem, { kind: "tool" }>;
export type ToolGroupTone = "error" | "warning" | "primary" | undefined;
export interface ToolRunRow {
  item: Tool;
  sameToolGroup: boolean;
  groupCount?: number | undefined;
  groupOutcome?: string | undefined;
  groupTone?: ToolGroupTone;
  /** Last chronological member of a same-tool group (its Mobile rail ends). */
  groupEnd?: boolean | undefined;
}

function groupOutcome(tools: readonly Tool[]): Pick<ToolRunRow, "groupOutcome" | "groupTone"> {
  let ok = 0;
  let failed = 0;
  let interrupted = 0;
  let running = 0;
  let unknown = 0;
  let seconds = 0;
  let hasTiming = true;
  for (const tool of tools) {
    if (tool.status === "completed") ok++;
    else if (tool.status === "failed") failed++;
    else if (tool.status === "cancelled" || tool.status === "interrupted") interrupted++;
    else if (tool.status === "pending" || tool.status === "in_progress") running++;
    else unknown++;
    if (hasTiming) {
      const duration = toolWallSeconds(tool);
      if (duration === undefined) hasTiming = false;
      else seconds += duration;
    }
  }
  const parts =
    ok === tools.length
      ? ["all ok"]
      : [
          failed && `${failed} failed`,
          interrupted && `${interrupted} interrupted`,
          running && `${running} running`,
          unknown && `${unknown} unknown`,
          ok && `${ok} ok`,
        ].filter(Boolean);
  // The sum is reported command execution time, not inferred wall-clock group
  // latency. Omit the fact entirely if any child has no timing evidence.
  if (hasTiming && Number.isFinite(seconds)) parts.push(`${Number(seconds.toFixed(1))}s`);
  return {
    groupOutcome: parts.join(" · "),
    groupTone: failed ? "error" : interrupted ? "warning" : running ? "primary" : undefined,
  };
}

/** Mark adjacent equal tool identities *inside* the existing tool run.
 * Stable primitive props let unaffected child rows keep their React memo
 * bailout even while the group's count/outcome changes. */
export function toolRunRows(group: readonly RenderItem[]): ToolRunRow[] {
  const rows: ToolRunRow[] = [];
  let pending: Tool[] = [];
  let identity = "";
  const flush = () => {
    if (pending.length === 0) return;
    if (pending.length === 1) rows.push({ item: pending[0]!, sameToolGroup: false });
    else {
      const heading = { groupCount: pending.length, ...groupOutcome(pending) };
      for (const [index, item] of pending.entries()) {
        rows.push({
          item, sameToolGroup: true,
          ...(index === 0 ? heading : {}),
          ...(index === pending.length - 1 ? { groupEnd: true } : {}),
        });
      }
    }
    pending = [];
  };
  for (const item of group) {
    if (item.kind !== "tool") {
      flush();
      continue;
    }
    const next = toolRowPresentation(item).identity;
    if (next !== identity) flush();
    identity = next;
    pending.push(item);
  }
  flush();
  return rows;
}
