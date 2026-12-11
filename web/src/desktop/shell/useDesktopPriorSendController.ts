import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { stripImageTokens } from "../../attachments";
import { canCheckDelivery } from "../../nativeDeliveryState";
import {
  cancelPriorSendDecisions,
  currentPriorSendDecision,
  finishPriorSendDecision,
  subscribePriorSendDecision,
  type PriorSendDecision,
} from "../../priorSendDecision";
import {
  hasPendingPriorSends,
  discardQueued,
  heldDeliveryDetails,
  retryQueued,
  saveHeldDeliveryAsDraft,
  useHeldDeliveries,
  useSessionObligations,
} from "../../useDeliveryAndQueueStore";
import type { PriorSendProps } from "./ResilienceSurfaces";

/** Mount once, in place of PriorSendDecisionSheet on Desktop only. */
export function useDesktopPriorSendController() {
  useEffect(() => () => cancelPriorSendDecisions(), []);
  return useSyncExternalStore(subscribePriorSendDecision, currentPriorSendDecision, () => null);
}

/** The view is keyed by request.id, so a later request never inherits saving state. */
export function useDesktopPriorSendDecision(request: PriorSendDecision): PriorSendProps | null {
  useHeldDeliveries();
  useSessionObligations(request.sessionId);
  const rows = heldDeliveryDetails(request.sessionId).filter((row) => request.ids.includes(row.id));
  const pending = hasPendingPriorSends(request.sessionId, request.ids);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  useEffect(() => {
    if (!pending && !saving) finishPriorSendDecision(request, true);
  }, [pending, saving, request]);
  if (!pending && !saving) return null;
  const ignore = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      for (const row of rows) {
        // A consumed-source attempt is a receipt copy of a saved message,
        // not another draft. Ignore retires only that local copy.
        if (row.nativeConsumeSource) await discardQueued(request.sessionId, row.id);
        else await saveHeldDeliveryAsDraft(request.sessionId, row.id);
      }
      finishPriorSendDecision(request, true);
    } catch {
      setError("Could not keep the old message. Nothing new was sent; please try again.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  return {
    rows: rows.map((row) => ({
      id: row.id,
      text: stripImageTokens(row.text).trim() || "Message with attachments",
      attachments: row.attachments,
      ...(row.currentTurn ? { currentTurn: true } : {}),
      ...(row.nativeReceipt ? { nativeReceipt: row.nativeReceipt } : {}),
      ...(row.nativeConsumeSource ? { nativeConsumeSource: row.nativeConsumeSource } : {}),
    })),
    saving,
    error,
    dismiss: () => {
      if (!inFlight.current) finishPriorSendDecision(request, false);
    },
    retry: () => {
      if (inFlight.current) return;
      rows.filter(canCheckDelivery).forEach((row) => retryQueued(request.sessionId, row.id));
      finishPriorSendDecision(request, false);
    },
    ignore: () => {
      void ignore();
    },
  };
}
