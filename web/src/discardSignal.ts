/** Only explicit, reviewed reasons may end a failure without a signal. */
export type DiscardReason =
  | "channel_closed"
  | "best_effort_cleanup"
  | "cancelled"
  | "shutdown"
  | "already_reported"
  | "infallible"
  | "idempotent_init"
  | "expected_absence";

export function discardSignal(_reason: DiscardReason, _error: unknown): void {}
