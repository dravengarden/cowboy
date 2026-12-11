import type { CurrentTurnConsumeSource } from "./currentTurnDelivery";

/** Only a terminal receipt is cached. Absence means observation is still
 * possible, never permission to inject again. */
export type NativeDeliveryReceipt = "not_delivered" | "unknown";

export interface NativeDeliveryState {
  currentTurn?: boolean;
  nativeReceipt?: NativeDeliveryReceipt;
  nativeConsumeSource?: CurrentTurnConsumeSource;
}

export function canCheckDelivery(row: NativeDeliveryState): boolean {
  return !row.currentTurn || row.nativeReceipt === undefined;
}

export function nativeDeliveryReason(row: NativeDeliveryState): string | undefined {
  if (!row.currentTurn) return undefined;
  if (row.nativeReceipt === "not_delivered") {
    return row.nativeConsumeSource
      ? "Not delivered. The original Queue/Draft message was not consumed."
      : "Not delivered to the selected turn. Return to drafts, then choose Next turn.";
  }
  if (row.nativeConsumeSource)
    return "Delivery unconfirmed. The original message remains server-owned; checking or dismissing this receipt does not resend or release it.";
  return "Delivery unconfirmed. Return to drafts to keep the message; check the transcript before sending it again.";
}

export function priorSendPreservation(rows: readonly NativeDeliveryState[]): string {
  if (rows.some((row) => row.currentTurn && row.nativeReceipt !== "not_delivered")) {
    return "Unconfirmed steering may still arrive. Draft copies are not sent; check the transcript before sending them again. Saved source messages stay in their original Queue or Drafts.";
  }
  if (rows.some((row) => row.nativeConsumeSource))
    return "Saved source messages stay in their original Queue or Drafts.";
  return "Ignored messages are preserved in Drafts";
}
