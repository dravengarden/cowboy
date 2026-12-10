import { failureNeedsAttention } from "../../backgroundTaskAcknowledgements";
import { taskHasConversation } from "../../backgroundWorkModel";
import { childRelation } from "../../sessions/sessionChildGroups";
import { waitingBackgroundTasks } from "../../backgroundActivity";
import { sessionCanWait } from "../attention/attentionRequests";
import type { TaskSummary } from "../../backgroundTasks";
import { callConversationId, managedChildParent } from "../../managedCalls";
import { observedTaskKindLabel, observedTaskNeedsClock, observedTaskTimeLabel } from "../../tasks/unifiedTasks";
import type { SessionMeta } from "../../protocol";
import type { StageSurface } from "../stage/tilingStore";
import { attachedAgentSession, sessionAvailable } from "./stageModel";

export type AgentSection = "needs" | "running" | "failed" | "done";
export interface StageAgent {
  key: string;
  title: string;
  detail: string;
  section: AgentSection;
  state: string;
  glyphStatus?: "interrupted" | "failed";
  surface: StageSurface;
  sessionId?: string;
  provider?: string | undefined;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  task?: TaskSummary;
  detailTask?: TaskSummary;
  detailPrefix?: string;
  /** Only observed terminal records may be cleared from this presentation.
   * A resumed operation has a different marker and becomes visible again. */
  finishedMarker?: string;
}

export const AGENT_SECTIONS: readonly { id: AgentSection; title: string }[] = [
  { id: "needs", title: "Needs you" },
  { id: "running", title: "Running" },
  { id: "done", title: "Completed" },
  { id: "failed", title: "Errors" },
];

/** Terminal outcomes (succeeded or failed) share history priority; the parent
 * agent handles child errors itself instead of letting stale errors squat ahead
 * of newer work. */
export function isTerminalAgentSection(section: AgentSection): boolean {
  return section === "done" || section === "failed";
}

function taskSection(task: TaskSummary): AgentSection {
  if (task.attention === "needs_you" || task.group === "needs_you" || failureNeedsAttention(task)) return "needs";
  if (task.group === "failed") return "failed";
  return ["done", "stopped", "ended"].includes(task.group) ? "done" : "running";
}

function sessionSection(session: SessionMeta, calls: ReadonlySet<string>): AgentSection {
  if (sessionCanWait(session) && calls.has(session.id)) return "needs";
  if (
    (session.attention?.approvals ?? 0) +
      (session.attention?.questions ?? 0) +
      (session.attention?.other ?? 0) >
    0
  )
    return "needs";
  if (
    session.status === "starting" ||
    session.status === "busy" ||
    (session.awaiting?.delegations ?? 0) > 0 ||
    waitingBackgroundTasks(session.background_tasks, session.passive_background_tasks) > 0
  )
    return "running";
  if (session.status === "crashed" || session.status === "interrupted") return "failed";
  return "done";
}

function sessionAgent(
  session: SessionMeta,
  calls: ReadonlySet<string>,
  authoritative: boolean,
  watch?: TaskSummary,
  now: number | null = Date.now(),
): StageAgent {
  const relation = childRelation(session) === "forked"
    ? "Fork"
    : childRelation(session) === "delegation"
      ? "Delegation"
      : "Worker";
  const live = sessionSection(session, calls);
  const staleWait =
    authoritative &&
    watch?.source === "watch" &&
    watch.watch?.attention !== "offline" &&
    live !== "needs" &&
    taskSection(watch) === "needs";
  const watched = watch && !staleWait ? taskSection(watch) : "done";
  const section =
    live === "needs" || watched === "needs"
      ? "needs"
      : live === "running" || watched === "running"
        ? "running"
        : live === "failed" || watched === "failed"
          ? "failed"
          : "done";
  return {
    key: `session:${session.id}`,
    title: session.title,
    detail: [relation, session.provider, staleWait || !watch ? undefined : taskDetail(watch, now)]
      .filter(Boolean)
      .join(" · "),
    ...(!staleWait && watch ? { detailTask: watch, detailPrefix: [relation, session.provider].filter(Boolean).join(" · ") } : {}),
    section,
    state:
      watch?.watch?.attention === "offline"
        ? "Machine offline"
        : section === "needs"
          ? "Action needed"
          : session.status === "interrupted"
            ? "Last turn interrupted"
            : session.status === "crashed"
              ? session.recoverable_live_worker
                ? "Turn failed · retry available"
                : "Turn failed"
              : session.status,
    ...(session.status === "interrupted"
      ? { glyphStatus: "interrupted" as const }
      : session.status === "crashed"
        ? { glyphStatus: "failed" as const }
        : {}),
    surface: { kind: "session", sessionId: session.id },
    sessionId: session.id,
    provider: session.provider,
    providerVersion: session.provider_version,
    providerDigest: session.provider_generation_digest,
    ...(isTerminalAgentSection(section)
      ? {
          finishedMarker: JSON.stringify([
            section,
            session.status,
            session.agent_session_id,
            watch?.sortAt,
            watch?.diag.sourceRevision,
          ]),
        }
      : {}),
  };
}

function taskDetail(task: TaskSummary, now: number | null = Date.now()): string {
  const row = task.unified;
  if (!row) return task.subtitle;
  const kind = observedTaskKindLabel(row);
  return [...new Set([kind, now === null && observedTaskNeedsClock(row) ? null : observedTaskTimeLabel(row, now ?? undefined), task.subtitle].filter(Boolean))].join(" · ");
}

export function agentDetailAt(row: StageAgent, now: number): string {
  return row.detailTask
    ? [row.detailPrefix, taskDetail(row.detailTask, now)].filter(Boolean).join(" · ")
    : row.detail;
}

function taskAgent(
  parent: string, task: TaskSummary, now: number | null,
  child: SessionMeta | undefined, owner: SessionMeta | undefined,
): StageAgent {
  const section = taskSection(task);
  return {
    key: `task:${parent}:${task.key}`,
    title: task.title,
    detail: taskDetail(task, now),
    section,
    state: task.chip,
    surface: {
      kind: task.source === "call" ? "call" : "tasks",
      sessionId: parent,
      itemId: task.key,
    },
    task,
    provider: child?.provider ?? task.call?.provider ?? task.watch?.provider ?? owner?.provider,
    providerVersion: child?.provider_version ?? task.call?.provider_version ?? task.watch?.providerVersion ??
      (!task.call && !task.watch ? owner?.provider_version : undefined),
    providerDigest: child?.provider_generation_digest ?? task.watch?.providerDigest ??
      (!task.call && !task.watch ? owner?.provider_generation_digest : undefined),
    detailTask: task,
    ...(isTerminalAgentSection(section)
      ? {
          finishedMarker: JSON.stringify([
            section,
            task.group,
            task.sortAt,
            task.diag.sourceRevision,
            task.call?.updated_at_ms,
          ]),
        }
      : {}),
  };
}

/** Merge real task authority (managed calls/reviews/subagents/watch rows)
 * with attached session provenance. A watch or managed child is not a
 * second copy of the ledger row. No synthetic activity. */
export function projectAgents(
  parent: string,
  sessions: readonly SessionMeta[],
  tasks: readonly TaskSummary[],
  callApprovalSessionIds: ReadonlySet<string> = new Set(),
  authoritative = false,
  now: number | null = Date.now(),
  parents?: ReadonlyMap<string, string>,
): StageAgent[] {
  const bySession = new Map(
    sessions.filter(sessionAvailable).map((session) => [session.id, session]),
  );
  const accounted = new Set<string>();
  const rows: StageAgent[] = [];
  for (const task of tasks) {
    if (!taskHasConversation(task)) continue;
    const watched =
      task.watch?.target ??
      (task.source !== "call" ? (task.unified?.child_session_id ?? undefined) : undefined);
    const session = watched ? bySession.get(watched) : undefined;
    if (task.watch && !session) continue;
    if (session && managedChildParent(session) === null) {
      if (accounted.has(session.id) || session.sidebar_detached || session.id === parent) continue;
      accounted.add(session.id);
      rows.push(sessionAgent(session, callApprovalSessionIds, authoritative, task, now));
      continue;
    }
    const child = task.call ? callConversationId(task.call) : task.unified?.child_session_id;
    if (child) accounted.add(child);
    rows.push(taskAgent(parent, task, now, child ? bySession.get(child) : undefined, bySession.get(parent)));
  }
  for (const session of sessions) {
    if (
      !sessionAvailable(session) ||
      session.sidebar_detached ||
      session.id === parent ||
      accounted.has(session.id) ||
      managedChildParent(session) !== null
    )
      continue;
    if (attachedAgentSession(session, parent, parents))
      rows.push(sessionAgent(session, callApprovalSessionIds, authoritative));
  }
  return [
    ...rows.filter((row) => row.section === "needs"),
    ...rows.filter((row) => row.section === "running"),
    ...rows.filter((row) => isTerminalAgentSection(row.section)),
  ];
}

export function visibleAgents(rows: readonly StageAgent[], cleared: ReadonlyMap<string, string>) {
  return rows.filter(
    (row) => row.finishedMarker === undefined || cleared.get(row.key) !== row.finishedMarker,
  );
}

export function stepAgent(
  rows: readonly StageAgent[],
  key: string | null,
  dir: -1 | 1,
): StageAgent | undefined {
  const index = rows.findIndex((row) => row.key === key);
  return rows[
    index < 0 ? (dir === 1 ? 0 : rows.length - 1) : (index + dir + rows.length) % rows.length
  ];
}

// The toggle is a focus stop, not an agent (and cannot be pinned or opened).
export const COMPLETED_TOGGLE = "completed-toggle";

export function defaultCompletedExpanded(rows: readonly StageAgent[], selected: string | null) {
  return (
    rows.every((row) => isTerminalAgentSection(row.section)) &&
    rows.some((row) => row.key === selected)
  );
}

export function agentFlyoutKeys(rows: readonly StageAgent[], expanded: boolean): string[] {
  const live = rows.filter((row) => !isTerminalAgentSection(row.section)).map((row) => row.key);
  const done = rows.filter((row) => isTerminalAgentSection(row.section));
  return done.length
    ? [...live, COMPLETED_TOGGLE, ...(expanded ? done.map((row) => row.key) : [])]
    : live;
}
