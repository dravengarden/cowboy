import { afterEach, describe, expect, it } from "bun:test";
import { fetchWorkflowDetail, fetchWorkflows, stopWorkflow } from "./api/workflowApi";
import { selectActiveWorkflowView } from "./tasks/WorkflowPanel";
import { countWorkflows, isWorkflowActive, type UseWorkflowsResult } from "./useWorkflows";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("workflowApi", () => {
  it("lists workflows, loads details, and posts stop", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.endsWith("/workflows")) {
        return jsonResponse({
          workflows: [
            {
              workflow_id: "wf-1",
              parent_session_id: "sess/a",
              description: "Audit",
              cwd: "/repo",
              state: "running",
              cleanup_state: "unconfirmed",
              output_tail: "",
              output_total_bytes: 0,
              output_truncated: false,
              created_at_ms: 1,
              updated_at_ms: 2,
            },
          ],
        });
      }
      if (url.endsWith("/workflows/wf-1")) {
        return jsonResponse({
          workflow: {
            workflow_id: "wf-1",
            parent_session_id: "sess/a",
            description: "Audit",
            cwd: "/repo",
            state: "running",
            cleanup_state: "unconfirmed",
            output_tail: "hi",
            output_total_bytes: 2,
            output_truncated: false,
            created_at_ms: 1,
            updated_at_ms: 2,
          },
          events: [
            {
              workflow_id: "wf-1",
              seq: 1,
              kind: "phase",
              phase_name: "scan",
              body: "Scanning repository",
              created_at_ms: 2,
            },
          ],
          agents: [],
        });
      }
      return jsonResponse({ stopped: true });
    }) as typeof fetch;

    const list = await fetchWorkflows("sess/a");
    expect(list).toHaveLength(1);
    expect(countWorkflows(list)).toEqual({ active: 1, total: 1 });
    expect(isWorkflowActive("running")).toBe(true);
    expect(isWorkflowActive("completed")).toBe(false);
    expect(isWorkflowActive("expired")).toBe(false);
    expect(isWorkflowActive("interrupted")).toBe(false);

    const detail = await fetchWorkflowDetail("sess/a", "wf-1");
    expect(detail?.workflow.workflow_id).toBe("wf-1");
    expect(detail?.events[0]?.body).toBe("Scanning repository");

    await stopWorkflow("sess/a", "wf-1");
    expect(calls).toEqual([
      { url: "/api/sessions/sess%2Fa/workflows", method: "GET" },
      { url: "/api/sessions/sess%2Fa/workflows/wf-1", method: "GET" },
      { url: "/api/sessions/sess%2Fa/workflows/wf-1/stop", method: "POST" },
    ]);
  });

  it("never binds stale previous detail when selection switches to another workflow", () => {
    const wfA = {
      workflow_id: "wf-a",
      parent_session_id: "sess-1",
      description: "First",
      cwd: "/repo",
      state: "running" as const,
      cleanup_state: "unconfirmed",
      output_tail: "",
      output_total_bytes: 0,
      output_truncated: false,
      created_at_ms: 1,
      updated_at_ms: 2,
    };
    const wfB = {
      ...wfA,
      workflow_id: "wf-b",
      description: "Second",
      state: "expired" as const,
    };
    const state: UseWorkflowsResult = {
      workflows: [wfA, wfB],
      selectedId: "wf-b",
      detail: {
        workflow: wfA,
        events: [
          {
            workflow_id: "wf-a",
            seq: 1,
            kind: "log",
            phase_name: null,
            body: "from A",
            created_at_ms: 3,
          },
        ],
        agents: [],
      },
      loading: false,
      error: null,
      busyId: null,
      selectWorkflow: () => {},
      refresh: () => {},
      stopWorkflow: async () => {},
    };
    const view = selectActiveWorkflowView(state);
    expect(view.summary?.workflow_id).toBe("wf-b");
    expect(view.summary?.state).toBe("expired");
    expect(view.detail).toBeNull();
  });
});
