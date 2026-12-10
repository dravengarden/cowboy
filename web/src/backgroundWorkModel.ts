import { type toolOrigin } from "./backgroundTaskOrigins";
export { createToolOriginLookup, toolOrigin } from "./backgroundTaskOrigins";
import { record } from "./tools/result";
import { callConversationId, elapsedLabel } from "./managedCalls";
import {
  extractRawShellCommand,
  flattenShellCommandText,
  unwrapShellLauncher,
} from "./tools/shellPreview";
import type { TaskSummary } from "./backgroundTaskSummaries";
import {
  ackKey,
  ackMarker,
  callHumanBlocker,
  canAcknowledge,
} from "./backgroundTaskAcknowledgements";
import { compactModelDisplayLabel } from "./modelPresentation";
import { compactTokens } from "./modelUsage";

/** Only transcript-bearing tasks belong to the conversational stage. */
export function taskHasConversation(task: TaskSummary): boolean {
  if (task.watch) return Boolean(task.watch.target);
  if (task.call) return Boolean(callConversationId(task.call));
  if (task.unified?.kind === "command") return false;
  if (task.unified?.child_session_id) return true;
  if (task.unified?.kind === "tool") return false;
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

export function toolCommand(
  task: TaskSummary,
  origin?: ReturnType<typeof toolOrigin>,
): string | undefined {
  const nativeCommand = record(origin?.rawInput)?.["CommandLine"];
  return (
    extractRawShellCommand(origin?.rawInput) ??
    (typeof nativeCommand === "string" && nativeCommand.trim() ? nativeCommand : undefined) ??
    task.unified?.command_preview ??
    undefined
  );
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
  const lines = unwrapShellLauncher(command).trim().split(/\r?\n/);
  while (
    lines.length > 1 &&
    /^(?:\s*$|(?:export\s+PATH=|set\s+-[a-z]*[eu][a-z]*(?:\s+pipefail)?|cd\s+)[^;&|]*$)/u.test(
      lines[0]!.trim(),
    )
  )
    lines.shift();
  return flattenShellCommandText(lines.join("\n"));
}

export function outputTail(text: string, count = 20): string {
  const tail = text.trimEnd();
  return count === 1
    ? tail.slice(tail.lastIndexOf("\n") + 1)
    : tail.split(/\r?\n/).slice(-count).join("\n");
}

export function taskExit(task: TaskSummary): string | undefined {
  const match = /\bexit(?:[ _]status|[ _]code)?\s*[:=]?\s*(-?\d+)\b/i.exec(
    task.unified?.outcome_detail ?? "",
  );
  return match ? "exit " + match[1] : undefined;
}

export function backgroundCounts(items: readonly BackgroundWorkItem[], activity = 0) {
  const count = (status: WorkStatus) => items.filter((item) => item.status === status).length;
  return {
    attention: count("needs_you"),
    running: count("running") || (items.every(isTerminalWork) ? activity : 0),
    failed: count("failed"),
    queued: count("queued"),
    interrupted: count("interrupted"),
    done: count("done"),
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
  contextPercent?: number | undefined;
  /** One-line evidence from the task itself, before optional live enrichment. */
  activity: string;
  seen?: boolean;
  sortAt: number;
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
  if (task.unified?.kind === "call") return "call";
  if (task.source === "approval") return "approval";
  const kind = task.unified?.task_kind;
  if (kind === "timer" || kind === "cron" || kind === "workflow") return "automation";
  if (
    task.source === "subagent" ||
    task.unified?.kind === "subagent" ||
    kind === "subagent" ||
    kind === "swarm"
  )
    return "subagent";
  if (task.unified?.child_session_id) return "delegate";
  return "command";
}

function statusOf(task: TaskSummary): WorkStatus {
  if (
    task.attention === "needs_you" ||
    task.group === "needs_you" ||
    task.attention === "failed_unseen"
  )
    return "needs_you";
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
    route: runtime && execution && runtime !== execution ? execution : (runtime ?? execution),
    usage: call?.usage?.total_tokens ?? (task.subagent?.tokens || undefined),
    contextPercent: watch?.contextPercent,
    activity: taskActivity(task, status),
    sortAt: task.sortAt,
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

/** A status/outcome is authoritative; recent output never overrides it. */
function taskActivity(task: TaskSummary, status: WorkStatus): string {
  if (status === "needs_you") {
    if (task.attention === "failed_unseen" && callHumanBlocker(task.call)) return task.chip;
    if (task.attention === "failed_unseen")
      return task.unified?.result_delivery === "undeliverable"
        ? "Result not delivered"
        : "Result delivery unknown";
    if (task.watch?.attention === "offline") return "Machine offline";
    if (task.watch?.attention === "approval") return "Waiting for approval";
    if (task.watch?.attention === "question") return "Waiting for answer to question";
    return task.approval
      ? [task.chip, task.subtitle].filter(Boolean).join(" · ")
      : task.unified?.outcome_detail || task.chip;
  }
  if (status === "failed" || status === "interrupted") {
    return (
      task.call?.error?.detail ||
      task.call?.error?.code.replaceAll("_", " ") ||
      task.subagent?.error ||
      task.unified?.outcome_detail ||
      task.health ||
      task.chip
    );
  }
  if (status === "done") {
    const verdict = task.call?.verdict?.replaceAll("_", " ");
    const findings = task.call?.finding_count;
    return (
      [
        verdict,
        findings === undefined
          ? undefined
          : `${findings} ${findings === 1 ? "finding" : "findings"}`,
      ]
        .filter(Boolean)
        .join(" · ") ||
      task.unified?.outcome_detail ||
      task.chip
    );
  }
  if (task.health || status === "queued" || task.group === "stopping")
    return task.health || task.chip;
  const activity = task.subagent?.activity;
  if (activity?.length && status === "running") {
    const activeTool = activity.findLast(
      (entry) =>
        entry.kind === "tool" && (entry.status === "in_progress" || entry.status === "running"),
    );
    return oneLine(activeTool?.text ?? activity.at(-1)?.text ?? "") || task.chip;
  }
  return task.chip;
}

/** A single, bounded display line, even for multiline provider diagnostics. */
export function oneLine(text: string): string {
  return text.trim().replace(/\s+/g, " ").slice(0, 320);
}

export function workActivity(item: BackgroundWorkItem, now: number, latest?: string): string {
  if (item.status === "running" && item.dueAtMs !== undefined && item.dueAtMs <= now)
    return "Due · awaiting confirmation";
  return oneLine(item.status === "running" && latest ? latest : item.activity);
}

export function workUsageLabel(item: BackgroundWorkItem): string {
  return [
    item.usage === undefined ? undefined : `${compactTokens(item.usage)} tok`,
    item.contextPercent === undefined ? undefined : `${item.contextPercent}% ctx`,
  ]
    .filter(Boolean)
    .join(" · ");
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

export function workModelParts(item: BackgroundWorkItem): {
  model: string;
  reasoning?: string | undefined;
} {
  const preset = item.preset ?? "";
  const match = /^(?:[^/]+\/)?(.+)-(low|medium|high|xhigh|max|minimal)$/i.exec(preset);
  return {
    model: item.model ? workModelName(item.model) : match ? workModelName(match[1]) : preset,
    reasoning:
      (item.reasoning ?? match?.[2]) === "default" ? undefined : (item.reasoning ?? match?.[2]),
  };
}

export function workModelLabel(item: BackgroundWorkItem): string {
  const { model, reasoning } = workModelParts(item);
  return [model, reasoning].filter(Boolean).join(" · ");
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

/** Dock clocks are independent of the inspector's compact metadata. */
export function workDockTime(item: BackgroundWorkItem, now: number): string {
  const start = item.startedAtMs;
  const finish = item.finishedAtMs;
  if (finish !== undefined && isTerminalWork(item)) {
    const duration = start === undefined ? undefined : `took ${compactDuration(start, finish)}`;
    const age = workFinishedAge(finish, now);
    return [duration, age].filter(Boolean).join(" · ");
  }
  if (start === undefined || isTerminalWork(item)) return "";
  if (finish !== undefined) return elapsedLabel(start, finish);
  const hours = Math.floor(Math.max(0, now - start) / 3_600_000);
  return hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : elapsedLabel(start, now);
}

function compactDuration(start: number, end: number): string {
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${seconds % 60 ? (seconds % 60) + "s" : ""}`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

export function workTier(item: BackgroundWorkItem): "agent" | "call" | "command" {
  if (item.kind === "delegate" || item.kind === "subagent") return "agent";
  if (item.kind === "command") return "command";
  return "call";
}

const TIER_ORDER = { agent: 0, call: 1, command: 2 } as const;

const ORDER: Record<WorkStatus, number> = {
  needs_you: 0,
  running: 1,
  failed: 3,
  queued: 2,
  interrupted: 3,
  done: 3,
};

export const RECENT_WORK_MS = 120_000;

export function isTerminalWork(item: BackgroundWorkItem): boolean {
  return (
    item.status === "done" ||
    item.status === "failed" ||
    (item.status === "interrupted" && item.finishedAtMs !== undefined)
  );
}

export function isEarlierWork(item: BackgroundWorkItem, now: number): boolean {
  return (
    isTerminalWork(item) &&
    item.finishedAtMs !== undefined &&
    now - item.finishedAtMs >= RECENT_WORK_MS
  );
}

export function workNeedsClock(item: BackgroundWorkItem): boolean {
  return (
    item.startedAtMs !== undefined || item.finishedAtMs !== undefined || item.dueAtMs !== undefined
  );
}

export function backgroundWorkItems(
  tasks: readonly TaskSummary[],
  now: number,
  acknowledged: (key: string, marker: string) => boolean = () => false,
  keepHistory = false,
): BackgroundWorkItem[] {
  let actionable = keepHistory;
  const items: BackgroundWorkItem[] = [];
  for (const task of tasks) {
    const item = backgroundWorkItem(task);
    if (canAcknowledge(task) && acknowledged(ackKey(task), ackMarker(task))) {
      item.status = task.group === "failed" ? "failed" : "interrupted";
      item.seen = true;
      item.attentionReason = undefined;
    }
    if (task.group === "unavailable") continue;
    if (item.status === "failed") {
      const unseen =
        !acknowledged(item.key, String(item.finishedAtMs)) && task.attention === "failed_unseen";
      item.seen ||= !unseen;
      actionable ||= unseen || (item.finishedAtMs !== undefined && !isEarlierWork(item, now));
    } else if (item.status === "done") {
      item.seen = acknowledged(item.key, String(item.finishedAtMs));
      actionable ||= !item.seen && item.finishedAtMs !== undefined && !isEarlierWork(item, now);
    } else if (!isTerminalWork(item)) {
      actionable = true;
    }
    if (task.acknowledgedBlocker) item.seen = true;
    items.push(item);
  }
  // A quiet transcript does not grow a permanent history ledger. While the
  // dock has work to show, however, keep the entire known history reachable
  // in place, including acknowledged failures and older successful attempts.
  if (!actionable) return [];
  return items.sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      (ORDER[a.status] < 3 ? TIER_ORDER[workTier(a)] - TIER_ORDER[workTier(b)] : 0) ||
      (b.finishedAtMs ?? b.startedAtMs ?? b.sortAt) -
        (a.finishedAtMs ?? a.startedAtMs ?? a.sortAt) ||
      a.key.localeCompare(b.key),
  );
}

export interface EarlierWorkGroup {
  status: WorkStatus;
  count: number;
  latestAt?: number | undefined;
  items: BackgroundWorkItem[];
}

export type DockEntry =
  | { kind: "row"; item: BackgroundWorkItem }
  | { kind: "earlier"; group: EarlierWorkGroup };

/** The Desktop roster never groups an unseen failure. Mobile makes older
 * failures/successes a final sheet entry, leaving live work in the snap rail. */
export function backgroundDockEntries(
  items: readonly BackgroundWorkItem[],
  now: number,
  desktop: boolean,
): {
  entries: DockEntry[];
  mobileEarlier: EarlierWorkGroup[];
  commands: BackgroundWorkItem[];
} {
  const earlier = new Map<WorkStatus, EarlierWorkGroup>();
  const rows: DockEntry[] = [];
  const commands: BackgroundWorkItem[] = [];
  let finished = 0;
  for (const item of items) {
    if (workTier(item) === "command" && item.status !== "needs_you") {
      commands.push(item);
      continue;
    }
    const old = isEarlierWork(item, now);
    const groupable = desktop
      ? isTerminalWork(item) && ++finished > 12
      : old && isTerminalWork(item);
    if (!groupable) {
      rows.push({ kind: "row", item });
      continue;
    }
    const group = earlier.get(item.status) ?? { status: item.status, count: 0, items: [] };
    group.count++;
    group.items.push(item);
    if (item.finishedAtMs !== undefined)
      group.latestAt = Math.max(group.latestAt ?? 0, item.finishedAtMs);
    earlier.set(item.status, group);
  }
  if (!desktop) return { entries: rows, mobileEarlier: [...earlier.values()], commands };
  // Insert an inline group after the individual rows of its status, not at
  // the top of a different group; the ordered live/current facts stay first.
  for (const group of earlier.values()) {
    const next = rows.findIndex(
      (row) =>
        (row.kind === "earlier" || workTier(row.item) !== "agent") &&
        ORDER[row.kind === "row" ? row.item.status : row.group.status] > ORDER[group.status],
    );
    rows.splice(next < 0 ? rows.length : next, 0, { kind: "earlier", group });
  }
  return { entries: rows, mobileEarlier: [], commands };
}

export function backgroundDockHasBody(items: readonly BackgroundWorkItem[]): boolean {
  return items.length > 0;
}

export function workFinishedAge(at: number, now: number): string {
  return now - at < 60_000 ? "just now" : `${compactDuration(at, now - ((now - at) % 60_000))} ago`;
}
