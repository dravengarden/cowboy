import {
  recordUiAnomaly,
  recordUiBreadcrumb,
  recordUiEvent,
  sanitizeUiTraceId,
  type UiTelemetryFields,
  type UiTelemetryClient,
} from "./uiTelemetry";

export const SLOW_LOAD_MS = 3000;
export function networkDiagnostic(
  sessionId: string | undefined,
  event: string,
  fields: UiTelemetryFields = {},
  level: "breadcrumb" | "info" | "anomaly" = "info",
  client?: UiTelemetryClient,
): void {
  const trace = sanitizeUiTraceId("s", sessionId);
  const code = `network.${event}`;
  if (client) {
    if (level === "anomaly") client.anomaly("network", code, code, fields, trace);
    else if (level === "breadcrumb") client.breadcrumb("network", code, code, fields, trace);
    else client.record("network", "info", code, code, fields, trace);
    return;
  }
  if (level === "anomaly") recordUiAnomaly("network", code, code, fields, trace);
  else if (level === "breadcrumb") recordUiBreadcrumb("network", code, code, fields, trace);
  else recordUiEvent("network", "info", code, code, fields, trace);
}
export function networkLoad(
  sessionId: string | undefined,
  kind: string,
  started: number,
  ok: boolean,
  fields: UiTelemetryFields = {},
  client?: UiTelemetryClient,
): void {
  const duration_ms = performance.now() - started;
  const slow =
    duration_ms >= SLOW_LOAD_MS &&
    fields.outcome !== "abort" &&
    fields.outcome !== "stale_epoch" &&
    ["bootstrap", "history_page", "image"].includes(kind);
  const suffix = !ok
    ? kind === "review"
      ? "review_read_failed"
      : kind === "image"
        ? "image_load_failed"
        : `${kind}_failed`
    : slow
      ? kind === "image"
        ? "image_load_slow"
        : `${kind}_slow`
      : null;
  networkDiagnostic(
    sessionId,
    suffix ? `anomaly.${suffix}` : `load.${kind}`,
    { ...fields, duration_ms, ok },
    suffix ? "anomaly" : kind === "image" ? "breadcrumb" : "info",
    client,
  );
}
