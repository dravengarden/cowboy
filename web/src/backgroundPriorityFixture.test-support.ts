import type { TaskRow } from "./api/sessionTasks";
import type { TaskSummary } from "./backgroundTaskSummaries";
import { callSummary } from "./backgroundTaskSummaries";
import { derive, type RenderItem } from "./derive";
import type { Envelope } from "./protocol";
import { observedRow, observedSnapshot } from "./tasks/observedTaskFixture.test-support";
import { mergeUnifiedTasks } from "./tasks/unifiedTasks";

export const SYNC_COMMANDS = [
  "hostname && cat /etc/columbus/config.json && systemctl status cowboy-controller 2>&1 | head -n 60",
  "git -C /work/matrix show --stat fe0efce81 && systemctl show matrix.service 2>&1 | head -n 60",
] as const;

function commandTool(
  id: string,
  command: string,
  result: string,
  status: string,
  seq: number,
): Envelope {
  return {
    session_id: "density-parent",
    seq,
    kind: "update",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: id,
      name: "run_command",
      title: command,
      kind: "execute",
      status,
      rawInput: { CommandLine: command, command, WaitMsBeforeAsync: 5000 },
      rawOutput: result,
    },
  };
}

/** Same legacy projection as the reported screenshot: two synchronous
 * nonzero results within the provider's 5s wait (not two background jobs). */
export function legacySyncFailureFixture(now: number) {
  const timeline = SYNC_COMMANDS.map((command, i) =>
    commandTool(
      "sync-" + i,
      command,
      `Created At: 2026-12-06T12:00:11Z\nCompleted At: 2026-12-06T12:00:1${2 + i}Z\nCommand exited with code 127.\nfixture: command not found`,
      "failed",
      i + 1,
    ),
  );
  const rows = SYNC_COMMANDS.map((command, i) =>
    observedRow({
      task_id: "legacy-sync-" + i,
      aliases: ["cmd:sync-" + i],
      entity_type: "terminal",
      task_kind: "command",
      title: command,
      command_preview: command,
      status: "failed",
      started_at_ms: now - 38 * 60_000 - 48_000,
      updated_at_ms: now,
      outcome_detail: "ended (exit status unknown)",
      reporting_freshness: "unreported",
    }),
  );
  return { rows, transcriptItems: derive(timeline) };
}

function project(rows: TaskRow[], transcriptItems: RenderItem[], prior: TaskSummary[] = []) {
  return {
    tasks: mergeUnifiedTasks(
      prior,
      { ...observedSnapshot(rows[0]!), items: rows },
      transcriptItems,
    ),
    transcriptItems,
  };
}

export function priorityFixture(
  mode: "sync" | "mixed" | "quiet",
  baseTasks: readonly TaskSummary[],
  now: number,
) {
  if (mode === "sync") {
    const { rows, transcriptItems } = legacySyncFailureFixture(now);
    return project(rows, transcriptItems);
  }
  const watch = baseTasks.find((task) => task.watch)!;
  const call = baseTasks.find((task) => task.call)!.call!;
  const review = callSummary({
    ...call,
    call_id: "priority-review",
    labels: { title: "Review dock density" },
    state: "completed",
    verdict: "approve",
    finding_count: 2,
    finished_at_ms: now - 12_000,
    updated_at_ms: now - 12_000,
    error: null,
    has_result: true,
  });
  if (mode === "quiet") return { tasks: [review], transcriptItems: [] };
  const command =
    "cd '/work/matrix' && MODE=fixture git -C /work/matrix show --stat fe0efce81 && echo done 2>&1 | head -n 60";
  const second = "env MODE=fixture systemctl status cowboy-controller 2>&1 | head -n 60";
  const failed = "nix develop -c just check-compact";
  const origins = [
    commandTool(
      "oldest",
      command,
      "Tool is running as a background task with Task ID: fixture/oldest\nVerifying 18 files",
      "completed",
      1,
    ),
    commandTool(
      "latest",
      second,
      "Tool is running as a background task with Task ID: fixture/latest\nService check pending",
      "completed",
      2,
    ),
    commandTool("failed", failed, "Command exited with code 1.", "failed", 3),
  ];
  const row = (id: string, line: string, extra: Partial<TaskRow>) =>
    observedRow({
      task_id: "priority-command-" + id,
      aliases: ["cmd:" + id],
      entity_type: "terminal",
      task_kind: "command",
      title: line,
      command_preview: line,
      background_confirmed: true,
      updated_at_ms: now,
      ...extra,
    });
  const rows = [
    row("oldest", command, { started_at_ms: now - 72_000 }),
    row("latest", second, { started_at_ms: now - 18_000 }),
    row("failed", failed, {
      status: "failed",
      result_delivery: "delivered",
      started_at_ms: now - 200_000,
      ended_at_ms: now - 180_000,
      outcome_detail: "exit 1",
    }),
  ];
  return project(rows, derive(origins), [
    watch,
    {
      ...watch,
      key: "priority-delegate-2",
      watch: { ...watch.watch!, taskId: "t16-sidebar-peek", startedAt: now - 54_000 },
    },
    review,
  ]);
}
