import { useSyncExternalStore } from "react";
import { SessionActionConfirmSheet } from "./SessionActionConfirmSheet";
import { sessionActionWithoutOwner, subscribeSessionAction } from "./sessionActionWait";

function pendingLabel(label: string): string {
  switch (label) {
    case "Move to Trash":
      return "Moving to Trash…";
    case "Clear conversation":
      return "Clearing conversation…";
    case "Delete session":
      return "Deleting session…";
    default:
      return "Working…";
  }
}

/** Direct actions (or a confirmation whose view was replaced) still have a
 *  visible, exclusive wait. An attached confirmation presents its own wait. */
export function SessionActionWaitDialog() {
  const pending = useSyncExternalStore(
    subscribeSessionAction,
    sessionActionWithoutOwner,
    () => null,
  );
  if (pending === null) return null;
  return (
    <SessionActionConfirmSheet
      open
      title={pending.label}
      label={pending.label}
      pendingLabel={pendingLabel(pending.label)}
      phase={pending.phase}
      onClose={() => pending.cancel?.()}
    />
  );
}
