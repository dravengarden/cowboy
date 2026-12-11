import { apiFetch, apiFetchText, apiParseJson } from "./httpClient";

export type WorkflowState =
  | "starting"
  | "running"
  | "cancelling"
  | "completed"
  | "failed"
  | "expired"
  | "stopped"
  | "interrupted";

export interface WorkflowSummary {
  workflow_id: string;
  parent_session_id: string;
  description: string;
  cwd: string;
  script_path?: string;
  state: WorkflowState;
  cleanup_state: string;
  current_phase?: string;
  exit_code?: number;
  error_line?: number;
  error_message?: string;
  output_tail: string;
  output_total_bytes: number;
  output_truncated: boolean;
  created_at_ms: number;
  started_at_ms?: number;
  finished_at_ms?: number;
  updated_at_ms: number;
}

export interface WorkflowEventRecord {
  workflow_id: string;
  seq: number;
  kind: string;
  phase_name?: string | null;
  body: string;
  created_at_ms: number;
}

export interface WorkflowAgentSummary {
  agent_id: string;
  session_id: string;
  phase_name?: string;
  role?: string;
  type_name: string;
  workspace_mode: string;
  branch_name?: string;
  last_head_commit?: string;
  model: string;
  enable_write_tools: boolean;
  single_shot: boolean;
  state: string;
  cleanup_state: string;
  turn_count: number;
  last_error?: string;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface WorkflowDetailView {
  workflow: WorkflowSummary;
  events: WorkflowEventRecord[];
  agents: WorkflowAgentSummary[];
}

interface WorkflowListResponse {
  workflows: WorkflowSummary[];
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await apiFetchText(res, true);
  let parsed: unknown = null;
  if (text.length === 0 && res.ok) apiParseJson(res, "null");
  if (text.length > 0) {
    try {
      parsed = apiParseJson(res, text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const errObj =
      parsed && typeof parsed === "object" && "error" in parsed
        ? (parsed as { error?: { message?: string } }).error
        : undefined;
    const msg =
      typeof errObj?.message === "string" && errObj.message.length > 0
        ? errObj.message
        : `Workflow request failed (${String(res.status)})`;
    throw new Error(msg);
  }
  return parsed as T;
}

function workflowsBase(sessionId: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/workflows`;
}

export async function fetchWorkflows(
  sessionId: string,
  signal?: AbortSignal,
): Promise<WorkflowSummary[]> {
  const res = await apiFetch(workflowsBase(sessionId), {
    expectedStatuses: [403, 404],
    cache: "no-store",
    ...(signal === undefined ? {} : { signal }),
  });
  if (res.status === 404 || res.status === 403) return [];
  const data = await parseJsonOrThrow<WorkflowListResponse>(res);
  return Array.isArray(data.workflows) ? data.workflows : [];
}

export async function fetchWorkflowDetail(
  sessionId: string,
  workflowId: string,
  signal?: AbortSignal,
): Promise<WorkflowDetailView | null> {
  const res = await apiFetch(
    `${workflowsBase(sessionId)}/${encodeURIComponent(workflowId)}`,
    {
      expectedStatuses: [403, 404],
      cache: "no-store",
      ...(signal === undefined ? {} : { signal }),
    },
  );
  if (res.status === 404 || res.status === 403) return null;
  return parseJsonOrThrow<WorkflowDetailView>(res);
}

export async function stopWorkflow(
  sessionId: string,
  workflowId: string,
): Promise<void> {
  const res = await apiFetch(
    `${workflowsBase(sessionId)}/${encodeURIComponent(workflowId)}/stop`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  await parseJsonOrThrow<unknown>(res);
}
