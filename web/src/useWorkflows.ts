import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchWorkflowDetail,
  fetchWorkflows,
  stopWorkflow as stopWorkflowApi,
  type WorkflowAgentSummary,
  type WorkflowDetailView,
  type WorkflowEventRecord,
  type WorkflowState,
  type WorkflowSummary,
} from "./api/workflowApi";

export type {
  WorkflowAgentSummary,
  WorkflowDetailView,
  WorkflowEventRecord,
  WorkflowState,
  WorkflowSummary,
};

export interface WorkflowCounts {
  active: number;
  total: number;
}

export function isWorkflowActive(state: WorkflowState): boolean {
  return state === "starting" || state === "running" || state === "cancelling";
}

export function countWorkflows(workflows: readonly WorkflowSummary[]): WorkflowCounts {
  let active = 0;
  for (const wf of workflows) {
    if (isWorkflowActive(wf.state)) active += 1;
  }
  return { active, total: workflows.length };
}

export interface UseWorkflowsResult {
  workflows: WorkflowSummary[];
  selectedId: string | null;
  detail: WorkflowDetailView | null;
  loading: boolean;
  error: string | null;
  busyId: string | null;
  selectWorkflow: (workflowId: string) => void;
  refresh: () => void;
  stopWorkflow: (workflowId: string) => Promise<void>;
}

const WORKFLOW_UPDATE_DEBOUNCE_MS = 120;

function useWorkflowRefreshTriggers(
  sessionId: string,
  enabled: boolean,
  onRefresh: () => void,
): void {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onRefresh();
      }, WORKFLOW_UPDATE_DEBOUNCE_MS);
    };
    const onUpdate = (ev: Event): void => {
      const detail = (ev as CustomEvent<{ sessionId?: string }>).detail;
      if (detail?.sessionId && detail.sessionId !== sessionId) return;
      schedule();
    };
    const onVisibility = (): void => {
      if (typeof document !== "undefined" && !document.hidden) schedule();
    };
    window.addEventListener("cowboy:workflow-updated", onUpdate);
    window.addEventListener("online", schedule);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      window.removeEventListener("cowboy:workflow-updated", onUpdate);
      window.removeEventListener("online", schedule);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled, onRefresh, sessionId]);
}

function useWorkflowListFetch(
  sessionId: string,
  enabled: boolean,
  nonce: number,
): {
  workflows: WorkflowSummary[];
  loading: boolean;
  error: string | null;
} {
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !sessionId) return;
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const list = await fetchWorkflows(sessionId, controller.signal);
        if (cancelled) return;
        setWorkflows(list);
        setError(null);
      } catch (err: unknown) {
        if (cancelled || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load workflows.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, nonce, sessionId]);

  return { workflows, loading, error };
}

interface KeyedWorkflowDetail {
  sessionId: string;
  workflowId: string;
  detail: WorkflowDetailView;
}

function useWorkflowDetailFetch(
  sessionId: string,
  workflowId: string | null,
  enabled: boolean,
  nonce: number,
): WorkflowDetailView | null {
  const [loaded, setLoaded] = useState<KeyedWorkflowDetail | null>(null);

  useEffect(() => {
    if (!enabled || !sessionId || !workflowId) {
      setLoaded(null);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    void (async () => {
      try {
        const next = await fetchWorkflowDetail(sessionId, workflowId, controller.signal);
        if (!cancelled) {
          setLoaded(next ? { sessionId, workflowId, detail: next } : null);
        }
      } catch {
        // List-level error surfaces connectivity failures; detail retries on next event.
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, nonce, sessionId, workflowId]);

  if (!loaded || loaded.sessionId !== sessionId || loaded.workflowId !== workflowId) {
    return null;
  }
  return loaded.detail;
}

export function useWorkflows(sessionId: string, enabled: boolean): UseWorkflowsResult {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback((): void => {
    if (mountedRef.current) setNonce((n) => n + 1);
  }, []);

  useWorkflowRefreshTriggers(sessionId, enabled, refresh);
  const { workflows, loading, error } = useWorkflowListFetch(sessionId, enabled, nonce);
  const effectiveSelectedId =
    selectedId && workflows.some((wf) => wf.workflow_id === selectedId)
      ? selectedId
      : (workflows[0]?.workflow_id ?? null);
  const detail = useWorkflowDetailFetch(sessionId, effectiveSelectedId, enabled, nonce);

  const stopWorkflow = useCallback(
    async (workflowId: string): Promise<void> => {
      setBusyId(workflowId);
      try {
        await stopWorkflowApi(sessionId, workflowId);
        if (mountedRef.current) setActionError(null);
        refresh();
      } catch (err: unknown) {
        if (mountedRef.current) {
          setActionError(err instanceof Error ? err.message : "Failed to stop workflow.");
        }
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [refresh, sessionId],
  );

  return {
    workflows,
    selectedId: effectiveSelectedId,
    detail,
    loading,
    error: actionError ?? error,
    busyId,
    selectWorkflow: setSelectedId,
    refresh,
    stopWorkflow,
  };
}
