import type { TaskRow } from "../api/sessionTasks";
import type { RenderItem } from "../derive";
import { createTaskToolLookup, type TaskToolOrigin } from "../backgroundTaskOrigins";
import { record, toolResult } from "../tools/result";

/** Compatibility with retained Antigravity adapters that reported *all*
 * run_command invocations, not only those which went async. New adapters
 * already separate foreground pins from background membership. Claude and
 * Codex native_acp rows come from explicit native background membership;
 * target_bg_command is an explicit asynchronous ledger. Do not second-guess
 * those sources from shell text, arbitrary wall-clock time or a Bash flag. */
function legacyCommand(row: TaskRow): boolean {
  return (
    row.source === "direct_native_observed" &&
    !row.background_confirmed &&
    (row.task_kind === "command" || row.task_kind === "daemon" || row.entity_type === "terminal")
  );
}

function synchronousLegacyCommand(row: TaskRow, origin: TaskToolOrigin | undefined): boolean {
  if (!legacyCommand(row) || origin?.toolName !== "run_command") return false;
  const input = record(origin.rawInput);
  const wait = input?.["WaitMsBeforeAsync"];
  const window = typeof wait === "number" && Number.isFinite(wait) && wait > 0 ? wait : undefined;
  const blocks = toolResult(origin.content).blocks;
  // Returning a task ID is authoritative even when stdout mentions an exit.
  if (
    blocks.some(
      (block) =>
        block.kind === "data" &&
        (typeof record(block.value)?.["taskId"] === "string" ||
          typeof record(block.value)?.["task_id"] === "string"),
    )
  )
    return false;
  const output = blocks.flatMap((block) => (block.kind === "text" ? [block.text] : [])).join("\n");
  if (/\btask id:\s*\S+/i.test(output)) return false;
  if (!["completed", "failed", "cancelled"].includes(origin.status)) {
    // An in-progress foreground call with a positive synchronous window is
    // not itself evidence of background work. Wait for its provider result.
    return window !== undefined && row.status === "running";
  }
  if (/\bcompleted synchronously\b/i.test(output)) return true;
  if (window === undefined) return false;
  const created = output.match(/^Created At:\s*([^\r\n]+)/m)?.[1];
  const completed = output.match(/^Completed At:\s*([^\r\n]+)/m)?.[1];
  if (!created || !completed) return false;
  const duration = Date.parse(completed) - Date.parse(created);
  return duration >= 0 && duration <= window;
}

/** Only positively identified foreground rows are suppressed on older
 * Controllers. Missing/evicted transcript history is not proof of anything. */
export function admittedBackgroundRows(rows: readonly TaskRow[], items: readonly RenderItem[]) {
  if (!rows.some(legacyCommand)) return rows;
  const originFor = createTaskToolLookup(items);
  return rows.filter(
    (row) => !legacyCommand(row) || !synchronousLegacyCommand(row, originFor(row)),
  );
}
