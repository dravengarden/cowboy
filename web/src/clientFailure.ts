import { SignalCodes } from "./signalCodes.generated";
import { recordUiEvent } from "./uiTelemetry";

export type ClientAction =
  | "send"
  | "queue"
  | "steer"
  | "clear"
  | "delete"
  | "rename"
  | "setup"
  | "automation"
  | "admin"
  | "document"
  | "review"
  | "attachment"
  | "clipboard"
  | "service_worker"
  | "native_bridge"
  | "session"
  | "socket";
export type ActionPhase =
  | "dispatch"
  | "ack"
  | "rollback"
  | "retry"
  | "read"
  | "resize"
  | "upload"
  | "register"
  | "update"
  | "cache"
  | "bridge"
  | "parse";
const errorKinds = new Set([
  "AbortError",
  "TimeoutError",
  "NotAllowedError",
  "NotFoundError",
  "QuotaExceededError",
  "InvalidStateError",
  "SecurityError",
  "DataError",
  "NotReadableError",
  "NetworkError",
  "OperationError",
  "TypeError",
  "SyntaxError",
  "RangeError",
  "Error",
]);
export function clientCause(error: unknown): string {
  return error instanceof Error && errorKinds.has(error.name) ? error.name : "unknown_error";
}
export function recordActionFailure(action: ClientAction, phase: ActionPhase, cause: string): void {
  recordUiEvent(
    "signals",
    cause === "AbortError" ? "info" : "warn",
    SignalCodes.SignalsActionFailed,
    "client action failed",
    { action, phase, error_kind: cause },
  );
}
export function recordActionCompleted(action: ClientAction, phase: ActionPhase): void {
  recordUiEvent("signals", "info", SignalCodes.SignalsActionCompleted, "client action completed", {
    action,
    phase,
  });
}
