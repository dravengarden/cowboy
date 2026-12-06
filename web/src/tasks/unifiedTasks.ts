import { useCallback, useEffect, useSyncExternalStore } from "react";
import { type SessionTasks, type TaskRow, type TaskStatus, listSessionTasks, taskStopTarget } from "../api/sessionTasks";
import type { TaskSummary } from "../backgroundTaskSummaries";
import { subscribeConnectionGeneration } from "../clientConnection";
import type { DisplayGroup } from "../subagents";

interface ActiveRead {
  snapshot: SessionTasks | null;
  listeners: Set<() => void>;
  request: AbortController | null;
  refreshPending: boolean;
}

const reads = new Map<string, ActiveRead>();

export function taskSnapshotChanged(
  snapshot: Pick<SessionTasks, "controller_boot_epoch" | "controller_watermark_seq"> | null,
  bootEpoch: string,
  watermark: number,
): boolean {
  return !snapshot || bootEpoch !== snapshot.controller_boot_epoch
    || watermark !== snapshot.controller_watermark_seq;
}

export function refreshUnifiedTasks(sessionId: string): void {
  const read = reads.get(sessionId);
  if (!read) return;
  if (read.request) {
    read.refreshPending = true;
    return;
  }
  const request = new AbortController();
  read.request = request;
  void listSessionTasks(sessionId, request.signal).then((snapshot) => {
    if (snapshot.session_id === sessionId && !request.signal.aborted) read.snapshot = snapshot;
  }).catch(() => {
    if (!request.signal.aborted) read.snapshot = null;
  }).finally(() => {
    if (request.signal.aborted) return;
    read.request = null;
    read.listeners.forEach((listener) => listener());
    if (read.refreshPending) {
      read.refreshPending = false;
      refreshUnifiedTasks(sessionId);
    }
  });
}

export function useUnifiedTasks(sessionId: string): SessionTasks | null {
  useEffect(() => {
    if (!sessionId) return;
    const changed = (event: Event): void => {
      const detail = (event as CustomEvent<{
        sessionId: string;
        bootEpoch: string;
        watermark: number;
      }>).detail;
      if (detail.sessionId !== sessionId) return;
      const current = reads.get(sessionId)?.snapshot;
      if (taskSnapshotChanged(current ?? null, detail.bootEpoch, detail.watermark)) {
        refreshUnifiedTasks(sessionId);
      }
    };
    globalThis.addEventListener("cowboy:session-tasks-updated", changed);
    const unsubscribe = subscribeConnectionGeneration(() => refreshUnifiedTasks(sessionId));
    return () => {
      globalThis.removeEventListener("cowboy:session-tasks-updated", changed);
      unsubscribe();
    };
  }, [sessionId]);
  return useSyncExternalStore(
    useCallback((notify: () => void) => {
      if (!sessionId) return () => {};
      let read = reads.get(sessionId);
      if (!read) {
        read = {snapshot: null, listeners: new Set(), request: null, refreshPending: false};
        reads.set(sessionId, read);
        refreshUnifiedTasks(sessionId);
      }
      read.listeners.add(notify);
      return () => {
        read.listeners.delete(notify);
        if (read.listeners.size === 0) {
          read.request?.abort();
          reads.delete(sessionId);
        }
      };
    }, [sessionId]),
    () => reads.get(sessionId)?.snapshot ?? null,
    () => null,
  );
}

export function currentUnifiedTask(sessionId: string, task: TaskRow): boolean {
  const row = reads.get(sessionId)?.snapshot?.items.find((row) => row.task_id === task.task_id);
  return row?.stop_capability === "supported"
    && row.child_session_id === task.child_session_id
    && JSON.stringify(taskStopTarget(row)) === JSON.stringify(taskStopTarget(task));
}

const STATUS: Record<TaskStatus, {group: DisplayGroup; chip: string}> = {
  queued: {group: "waiting", chip: "Queued"},
  starting: {group: "active", chip: "Starting"},
  running: {group: "active", chip: "Running"},
  waiting_input: {group: "needs_you", chip: "Waiting for input"},
  stopping: {group: "stopping", chip: "Stopping"},
  done: {group: "done", chip: "Done"},
  failed: {group: "failed", chip: "Failed"},
  stopped: {group: "stopped", chip: "Stopped"},
  expired: {group: "failed", chip: "Expired"},
  interrupted: {group: "failed", chip: "Interrupted"},
};

function summary(row: TaskRow, prior: TaskSummary | undefined): TaskSummary {
  const status = STATUS[row.status];
  const stale = row.reporting_freshness === "stale";
  const source = prior?.source ?? "observed";
  const anchored = prior?.anchorSeq ?? row.anchor_seq;
  return {
    key: prior?.key ?? row.task_id,
    source,
    title: row.title,
    subtitle: row.command_preview === row.title ? "" : row.command_preview ?? prior?.subtitle ?? "",
    group: stale ? "not_reporting" : status.group,
    chip: stale ? "Not reporting" : status.chip,
    attention: row.needs_user_action ? "needs_you" : (prior?.attention ?? "none"),
    parentKey: prior?.parentKey ?? null,
    childAttention: prior?.childAttention ?? 0,
    childCount: prior?.childCount ?? 0,
    canStop: row.stop_capability === "supported",
    anchorSeq: anchored,
    health: stale ? "Last observed on the worker" : null,
    pendingRequests: prior?.pendingRequests ?? 0,
    sortAt: row.updated_at_ms,
    diag: prior?.diag ?? {
      source, entity: row.task_id, execution: row.source, incarnation: row.delivery_worker_epoch,
      sourceRevision: String(row.assignment_generation ?? ""), observedSeq: null,
      anchorSeq: anchored, reconciledBy: null, reconciledAt: null,
    },
    ...(prior?.subagent ? {subagent: prior.subagent} : {}),
    ...(prior?.call ? {call: prior.call} : {}),
    unified: row,
  };
}

export function mergeUnifiedTasks(legacy: TaskSummary[], snapshot: SessionTasks | null): TaskSummary[] {
  if (!snapshot) return legacy.map((task) =>
    task.subagent?.incarnation === "durable-subagent-v1" ? {...task, canStop: false} : task,
  );
  const byKey = new Map(legacy.map((task) => [task.key, task]));
  const covered = new Set<string>();
  const rows = snapshot.items.map((row) => {
    const alias = row.aliases[0];
    const key = alias && (row.kind === "call" || row.kind === "subagent")
      ? `${row.kind}:${alias}`
      : undefined;
    const prior = key && !covered.has(key) ? byKey.get(key) : undefined;
    if (key && prior) covered.add(key);
    return summary(row, prior);
  });
  return [...rows, ...legacy.filter((task) => !covered.has(task.key)).map((task) =>
    task.subagent?.incarnation === "durable-subagent-v1" ? {...task, canStop: false} : task,
  )];
}
