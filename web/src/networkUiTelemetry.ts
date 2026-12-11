import { UI_DOMAIN_EVENTS } from "./signalCodes.generated";
type NetworkEvent = keyof typeof UI_DOMAIN_EVENTS.network;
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
  event: NetworkEvent,
  fields: UiTelemetryFields = {},
  level: "breadcrumb" | "info" | "anomaly" = "info",
  client?: UiTelemetryClient,
): void {
  const trace = sanitizeUiTraceId("s", sessionId);
  const code = UI_DOMAIN_EVENTS.network[event];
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
const LOAD_EVENTS = {
  bootstrap: ["load.bootstrap", "anomaly.bootstrap_failed", "anomaly.bootstrap_slow"],
  history_page: ["load.history_page", "anomaly.history_page_failed", "anomaly.history_page_slow"],
  image: ["load.image", "anomaly.image_load_failed", "anomaly.image_load_slow"],
  delivery_options: ["load.delivery_options", "anomaly.delivery_options_failed", null],
  replica: ["load.replica", "anomaly.replica_failed", null],
  review: ["load.review", "anomaly.review_read_failed", null],
} as const satisfies Record<string, readonly [NetworkEvent, NetworkEvent, NetworkEvent | null]>;

export function networkLoad(
  sessionId: string | undefined,
  kind: keyof typeof LOAD_EVENTS,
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
  const [completed, failed, slowCode] = LOAD_EVENTS[kind];
  const suffix = !ok ? failed : slow ? slowCode : null;
  networkDiagnostic(
    sessionId,
    suffix ?? completed,
    { ...fields, duration_ms, ok },
    suffix ? "anomaly" : kind === "image" ? "breadcrumb" : "info",
    client,
  );
}
