import type { RenderItem } from "./derive";
import { callConversationId, elapsedLabel } from "./managedCalls";
import { flattenShellCommandText } from "./tools/shellPreview";
import type { TaskSummary } from "./backgroundTaskSummaries";
import { compactModelDisplayLabel } from "./modelPresentation";

/** Only transcript-bearing tasks belong to the conversational stage. */
export function taskHasConversation(task: TaskSummary): boolean {
  if (task.watch) return Boolean(task.watch.target);
  if (task.call) return Boolean(callConversationId(task.call));
  if (task.unified?.kind === "command" || task.unified?.kind === "tool") return false;
  if (task.unified?.child_session_id) return true;
  if (
    task.unified?.kind === "subagent" &&
    task.unified.output_capability === "transcript" &&
    task.subagent
  )
    return true;
  return (
    task.source === "subagent" &&
    Boolean(task.subagent) &&
    (!task.unified || task.unified.output_capability === "transcript")
  );
}

export function toolOnlyTask(task: TaskSummary): boolean {
  return !taskHasConversation(task) && task.source !== "approval";
}

export function toolOrigin(task: TaskSummary, items: readonly RenderItem[]) {
  const row = task.unified;
  if (!row) return undefined;
  const matches = items.filter(
    (item): item is Extract<RenderItem, { kind: "tool" }> =>
      item.kind === "tool" &&
      (item.key === String(task.anchorSeq) || row.aliases.includes(item.id)),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function toolCommand(
  task: TaskSummary,
  origin?: ReturnType<typeof toolOrigin>,
): string | undefined {
  const input = origin?.rawInput;
  const command =
    input && typeof input === "object" ? (input as Record<string, unknown>)["command"] : undefined;
  return typeof command === "string" && command.trim()
    ? command
    : (task.unified?.command_preview ?? undefined);
}

export function workPreview(item: BackgroundWorkItem): string {
  return item.kind === "command"
    ? commandPreview(item.command ?? item.title)
    : [
        item.title,
        item.command && item.command !== item.title ? commandPreview(item.command) : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
}

export function commandPreview(command: string): string {
  const lines = command.trim().split(/\r?\n/);
  while (
    lines.length > 1 &&
    /^(?:export\s+PATH=|set\s+-[a-z]*[eu][a-z]*(?:\s+pipefail)?|cd\s+)[^;&|]*$/u.test(
      lines[0]!.trim(),
    )
  )
    lines.shift();
  return flattenShellCommandText(lines.join("\n"));
}

export function outputTail(text: string, count = 20): string {
  return text.trimEnd().split(/\r?\n/).slice(-count).join("\n");
}

export function taskExit(task: TaskSummary): string | undefined {
  const match = /\bexit(?:[ _]status|[ _]code)?\s*[:=]?\s*(-?\d+)\b/i.exec(
    task.unified?.outcome_detail ?? "",
  );
  return match ? "exit " + match[1] : undefined;
}

export function backgroundCounts(items: readonly BackgroundWorkItem[], activity = 0) {
  return {
    running:
      items.filter((item) => item.status === "running" || item.status === "queued").length ||
      (items.length === 0 ? activity : 0),
    attention: items.filter((item) => item.status === "needs_you").length,
    failed: items.filter((item) => item.status === "failed").length,
  };
}

export type WorkStatus = "needs_you" | "failed" | "running" | "queued" | "done" | "interrupted";
export type WorkKind =
  | "delegate"
  | "review"
  | "call"
  | "subagent"
  | "command"
  | "automation"
  | "approval";

export interface BackgroundWorkItem {
  key: string;
  kind: WorkKind;
  title: string;
  status: WorkStatus;
  attentionReason?: string | undefined;
  provider?: string | undefined;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  model?: string | undefined;
  reasoning?: string | undefined;
  preset?: string | undefined;
  startedAtMs?: number | undefined;
  finishedAtMs?: number | undefined;
  dueAtMs?: number | undefined;
  route?: string | undefined;
  usage?: number | undefined;
  verdict?: string | undefined;
  findings?: number | undefined;
  diagnostic: string;
  toolOnly?: boolean;
  command?: string | undefined;
  exit?: string | undefined;
  open: { kind: "session" | "call"; id: string } | { kind: "task"; key: string };
}

function kindOf(task: TaskSummary): WorkKind {
  if (task.watch) return "delegate";
  if (task.call) return task.call.purpose.includes("review") ? "review" : "call";
  if (task.source === "approval") return "approval";
  const kind = task.unified?.task_kind;
  if (kind === "timer" || kind === "cron" || kind === "workflow") return "automation";
  if (task.source === "subagent" || kind === "subagent" || kind === "swarm") return "subagent";
  return "command";
}

function statusOf(task: TaskSummary): WorkStatus {
  if (task.attention === "needs_you" || task.group === "needs_you") return "needs_you";
  if (task.group === "not_reporting" || task.group === "unavailable") return "interrupted";
  if (task.unified?.status === "interrupted" || task.group === "stopped" || task.group === "ended")
    return "interrupted";
  if (task.group === "failed") return "failed";
  if (task.group === "done") return "done";
  if (
    task.watch?.state === "queued" ||
    task.call?.state === "queued" ||
    task.unified?.status === "queued" ||
    task.group === "waiting"
  )
    return "queued";
  return "running";
}

export function backgroundWorkItem(task: TaskSummary): BackgroundWorkItem {
  const { call, watch, unified } = task;
  const status = statusOf(task);
  const runtime = call?.runtime_machine_id ?? watch?.machine;
  const execution = call?.placement.machine_id ?? watch?.executionMachine;
  return {
    key: task.key,
    kind: kindOf(task),
    title: watch?.taskId || task.title,
    toolOnly: toolOnlyTask(task),
    command: toolCommand(task),
    exit: taskExit(task),
    status,
    attentionReason:
      status === "needs_you"
        ? (watch?.attention ??
          (task.source === "approval" || task.pendingRequests > 0 ? "approval" : "question"))
        : undefined,
    provider: watch?.provider || call?.provider,
    providerVersion: watch?.providerVersion ?? call?.provider_version ?? undefined,
    providerDigest: watch?.providerDigest,
    model: watch?.model ?? call?.configuration?.["model"] ?? task.subagent?.model ?? undefined,
    reasoning:
      watch?.reasoning ??
      call?.configuration?.["reasoning_effort"] ??
      call?.configuration?.["effort"],
    preset: watch?.preset ?? call?.preset ?? undefined,
    startedAtMs:
      watch?.startedAt ?? unified?.started_at_ms ?? call?.started_at_ms ?? call?.created_at_ms,
    finishedAtMs:
      unified?.ended_at_ms ??
      (unified && ["done", "failed", "stopped", "expired", "interrupted"].includes(unified.status)
        ? unified.updated_at_ms
        : undefined) ??
      call?.finished_at_ms ??
      (call && ["completed", "failed", "cancelled"].includes(call.state)
        ? call.updated_at_ms
        : undefined),
    dueAtMs: unified?.due_at_ms ?? undefined,
    route:
      runtime && execution && runtime !== execution
        ? runtime + " → " + execution
        : (runtime ?? execution),
    usage: call?.usage?.total_tokens ?? (task.subagent?.tokens || undefined),
    verdict: call?.verdict,
    findings: call?.finding_count,
    diagnostic: task.health ?? task.chip,
    open: watch
      ? { kind: "session", id: watch.target }
      : call
        ? { kind: "call", id: call.call_id }
        : { kind: "task", key: task.key },
  };
}

/** Preserve versions for the Codex aliases that the Sidebar abbreviates to
 * a single family token. A dock may contain several generations at once. */
function workModelName(model: string | undefined): string {
  const label = compactModelDisplayLabel(model);
  if (/^(Sol|Astra|Luna)$/i.test(label)) {
    const version = model?.match(/\b(\d+)[.-](\d+)\b/);
    if (version) return `${label} ${version[1]}.${version[2]}`;
  }
  return label;
}

export function workModelLabel(item: BackgroundWorkItem): string {
  if (item.model || item.reasoning)
    return [workModelName(item.model), item.reasoning].filter(Boolean).join(" · ");
  const preset = item.preset ?? "";
  const match = /^(?:[^/]+\/)?(.+)-(low|medium|high|xhigh|max|minimal)$/i.exec(preset);
  return match ? [workModelName(match[1]), match[2]].join(" · ") : preset;
}

export function workNeedsClock(task: TaskSummary, now: number): boolean {
  const item = backgroundWorkItem(task);
  return item.status === "running" || item.status === "queued"
    ? item.startedAtMs !== undefined || item.dueAtMs !== undefined
    : item.status === "done" &&
        item.finishedAtMs !== undefined &&
        now - item.finishedAtMs < 120_000;
}

export function workTime(item: BackgroundWorkItem, now: number): string {
  if (item.attentionReason) return item.attentionReason;
  if (
    item.startedAtMs === undefined ||
    (["done", "failed", "interrupted"].includes(item.status) && item.finishedAtMs === undefined)
  )
    return "";
  if (item.toolOnly) return elapsedLabel(item.startedAtMs, item.finishedAtMs ?? now);
  const minutes = Math.max(0, Math.floor(((item.finishedAtMs ?? now) - item.startedAtMs) / 60_000));
  if (minutes >= 1440) return Math.floor(minutes / 1440) + "d";
  if (minutes >= 60) return Math.floor(minutes / 60) + "h";
  return minutes ? minutes + "m" : "now";
}

const ORDER: Record<WorkStatus, number> = {
  needs_you: 0,
  failed: 1,
  running: 2,
  queued: 3,
  interrupted: 4,
  done: 5,
};

export function backgroundWorkItems(
  tasks: readonly TaskSummary[],
  now: number,
  acknowledged: (key: string, marker: string) => boolean = () => false,
): BackgroundWorkItem[] {
  return tasks
    .map(backgroundWorkItem)
    .filter((item, index) => {
      if (item.status === "failed")
        return (
          tasks[index]?.attention === "failed_unseen" ||
          (tasks[index]?.source === "observed" &&
            !acknowledged(item.key, String(item.finishedAtMs)))
        );
      if (item.status === "done")
        return (
          item.finishedAtMs !== undefined &&
          now - item.finishedAtMs < 120_000 &&
          !acknowledged(item.key, String(item.finishedAtMs))
        );
      if (item.status === "interrupted" && item.finishedAtMs !== undefined) return false;
      return (
        tasks[index]?.group !== "stopped" &&
        tasks[index]?.group !== "ended" &&
        tasks[index]?.group !== "unavailable"
      );
    })
    .sort(
      (a, b) =>
        ORDER[a.status] - ORDER[b.status] ||
        (a.status === "done"
          ? (b.finishedAtMs ?? 0) - (a.finishedAtMs ?? 0)
          : (a.startedAtMs ?? 0) - (b.startedAtMs ?? 0)) ||
        a.key.localeCompare(b.key),
    );
}
