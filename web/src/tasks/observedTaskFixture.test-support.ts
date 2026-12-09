import type { SessionTasks, TaskRow } from "../api/sessionTasks";

export function observedRow(extra: Partial<TaskRow> = {}): TaskRow {
  return {
    task_id: "native",
    aliases: [],
    kind: "tool",
    entity_type: "task",
    source: "direct_native_observed",
    status: "running",
    needs_user_action: false,
    outcome_detail: null,
    reporting_freshness: "live",
    title: "780",
    command_preview: "Check build",
    task_kind: "timer",
    started_at_ms: null,
    ended_at_ms: null,
    updated_at_ms: 3000,
    stop_capability: "none",
    output_capability: "none",
    output_total_bytes: null,
    child_session_id: null,
    anchor_seq: null,
    delivery_worker_epoch: null,
    delivery_turn_id: null,
    turn_seq: null,
    assignment_generation: null,
    ...extra,
  };
}

export function observedSnapshot(row: TaskRow): SessionTasks {
  return {
    session_id: "root",
    controller_boot_epoch: "boot",
    controller_watermark_seq: 1,
    complete: true,
    active_count: 1,
    unobserved_extra_count: 0,
    items: [row],
  };
}
