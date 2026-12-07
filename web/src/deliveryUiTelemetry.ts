import {
  recordUiAnomaly,
  recordUiBreadcrumb,
  recordUiEvent,
  sanitizeUiTraceId,
  type UiTelemetryFields,
  type UiTelemetryClient,
} from "./uiTelemetry";

type Domain = "draft" | "queue" | "delivery";
export function deliveryDiagnostic(
  domain: Domain,
  sessionId: string,
  event: string,
  fields: UiTelemetryFields = {},
  level: "breadcrumb" | "info" | "anomaly" = "info",
  client?: UiTelemetryClient,
): void {
  const trace = sanitizeUiTraceId("s", sessionId);
  const code = `${domain}.${event}`;
  if (client) {
    if (level === "anomaly") client.anomaly(domain, code, code, fields, trace);
    else if (level === "breadcrumb") client.breadcrumb(domain, code, code, fields, trace);
    else client.record(domain, "info", code, code, fields, trace);
    return;
  }
  if (level === "anomaly") recordUiAnomaly(domain, code, code, fields, trace);
  else if (level === "breadcrumb") recordUiBreadcrumb(domain, code, code, fields, trace);
  else recordUiEvent(domain, "info", code, code, fields, trace);
}
export function draftLocal(
  sessionId: string,
  action: "persist" | "restore" | "clear" | "discard",
  draft: { text: string; attachments: readonly unknown[] } | null,
  storage: "ls" | "idb",
): void {
  deliveryDiagnostic(
    "draft",
    sessionId,
    `local.${action}`,
    { doc_len: draft?.text.length ?? 0, attachment_count: draft?.attachments.length ?? 0, storage },
    action === "restore" ? "info" : "breadcrumb",
  );
}

export async function observeMutation<T>(
  sessionId: string,
  action: string,
  id: string,
  queueLength: number,
  run: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  const draft = action.endsWith("Draft") && action !== "returnQueuedToDraft";
  const report = (ok: boolean) =>
    deliveryDiagnostic(
      draft ? "draft" : "queue",
      sessionId,
      ok
        ? draft
          ? "server.action"
          : "mutation"
        : draft
          ? "anomaly.server_action_failed"
          : "anomaly.mutation_failed",
      {
        action,
        row_id: draft ? undefined : id,
        draft_id: draft ? id : undefined,
        queue_len: queueLength,
        duration_ms: performance.now() - start,
        outcome: ok ? "ok" : "error",
        error_kind: ok ? undefined : "mutation",
      },
      ok ? "info" : "anomaly",
    );
  try {
    const value = await run();
    report(true);
    return value;
  } catch (error) {
    report(false);
    throw error;
  }
}

// Track only recent, locally originating operation IDs. Eviction is harmless:
// a restored outbox or a late echo still produces a receipt without latency.
const dispatchedAt = new Map<string, number>();
export function deliveryDispatch(
  sessionId: string,
  mutator: string,
  cmid: string,
  sent: boolean,
  socket?: WebSocket | null,
): void {
  if (sent && !dispatchedAt.has(cmid)) {
    if (dispatchedAt.size >= 384) {
      const oldest = dispatchedAt.keys().next().value;
      if (oldest !== undefined) dispatchedAt.delete(oldest);
    }
    dispatchedAt.set(cmid, performance.now());
  }
  deliveryDiagnostic(
    "delivery",
    sessionId,
    "ws.dispatch",
    { mutator, cmid, sent, ws_state: socket?.readyState, buffered_bytes: socket?.bufferedAmount },
    "breadcrumb",
  );
}

export function deliveryEcho(
  sessionId: string,
  cmid: string,
  via: "echo" | "patch" | "snapshot",
): void {
  const started = dispatchedAt.get(cmid);
  dispatchedAt.delete(cmid);
  deliveryDiagnostic("delivery", sessionId, "echo.reconcile", {
    cmid,
    via,
    latency_ms: started === undefined ? undefined : performance.now() - started,
  });
}
