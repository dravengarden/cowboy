import { apiFetch, apiFetchJson } from "./api/httpClient";
import { networkLoad } from "./networkUiTelemetry";
import { currentTurnReporter } from "./deliveryUiTelemetry";
export type CurrentTurnOutcome =
  | "injected"
  | "submitted"
  | "not_delivered"
  | "unknown";

export interface DeliveryTarget {
  worker_epoch: string;
  turn_id: string;
}

export interface CurrentTurnConsumeSource {
  kind: "draft" | "queued";
  id: string;
}

export interface CurrentTurnRegistry {
  stage(
    id: string,
    target: DeliveryTarget,
    nextCheckpoint: boolean,
    consume?: CurrentTurnConsumeSource,
  ): Promise<CurrentTurnOutcome> | null;
  cancel(id: string): void;
  takePayload(id: string): {
    target: DeliveryTarget;
    nextCheckpoint: boolean;
    consumeSource?: CurrentTurnConsumeSource;
  } | null;
  finish(id: string, outcome: CurrentTurnOutcome): void;
}

export function createCurrentTurnRegistry(): CurrentTurnRegistry {
  const fresh = new Set<string>();
  const targets = new Map<string, DeliveryTarget>();
  const consumes = new Map<string, CurrentTurnConsumeSource>();
  const checkpoints = new Set<string>();
  const settlers = new Map<string, (outcome: CurrentTurnOutcome) => void>();
  return {
    stage(id, target, nextCheckpoint, consume) {
      targets.set(id, target);
      if (consume) consumes.set(id, consume);
      if (nextCheckpoint) checkpoints.add(id);
      fresh.add(id);
      return consume
        ? new Promise<CurrentTurnOutcome>((resolve) => settlers.set(id, resolve))
        : null;
    },
    cancel(id) {
      settlers.delete(id);
      fresh.delete(id);
      targets.delete(id);
      consumes.delete(id);
      checkpoints.delete(id);
    },
    takePayload(id) {
      const isFresh = fresh.delete(id);
      const target = targets.get(id);
      if (!isFresh || !target) return null;
      const consumeSource = consumes.get(id);
      return {
        target,
        nextCheckpoint: checkpoints.has(id),
        ...(consumeSource ? { consumeSource } : {}),
      };
    },
    finish(id, outcome) {
      settlers.get(id)?.(outcome);
      settlers.delete(id);
      targets.delete(id);
      consumes.delete(id);
      checkpoints.delete(id);
    },
  };
}

export async function captureDeliveryTarget(
  session: string,
): Promise<DeliveryTarget> {
  // Captured at activation when the picker had no fresh target yet; retried
  // like the picker's read so one slow request does not refuse the Steer.
  let response: Response | null = null;
  let failure: unknown = null;
  for (const [index, delay] of [0, 400, 1200].entries()) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const started = performance.now();
    try {
      response = await apiFetch(
        `/api/sessions/${encodeURIComponent(session)}/delivery-options`,
        {
          signal: AbortSignal.timeout(5000),
          cache: "no-store",
        },
      );
      networkLoad(session, "delivery_options", started, response.ok, { op: "capture_target", attempt: index + 1, status: response.status });
      if (response.ok) break;
    } catch (error) {
      networkLoad(session, "delivery_options", started, false, { op: "capture_target", attempt: index + 1 });
      failure = error;
      response = null;
    }
  }
  if (!response?.ok) {
    throw failure instanceof Error && failure.name !== "TimeoutError"
      ? failure
      : new Error("Delivery options are unavailable.");
  }
  const options = await apiFetchJson(response) as { target?: DeliveryTarget | null };
  if (!options.target) {
    throw new Error("The active turn is no longer available.");
  }
  return options.target;
}

/** Only the originating gesture may POST. Reload/reconnect and explicit Retry
 * observe the original receipt; they cannot inject into a later turn. */
export async function deliverCurrentTurn(
  session: string,
  operation: string,
  payload: {
    text: string;
    content: unknown[];
    target?: DeliveryTarget;
    nextCheckpoint?: boolean;
    consumeSource?: { kind: "draft" | "queued"; id: string };
  } | null,
  request: typeof apiFetch = apiFetch,
): Promise<CurrentTurnOutcome> {
  const root = `/api/sessions/${encodeURIComponent(session)}`;
  const deadline = Date.now() + 35_000;
  const settle = currentTurnReporter(session, payload?.nextCheckpoint ? "tool_boundary" : "steer", Boolean(payload?.target), operation);
  try {
    let response = payload === null
      ? await request(`${root}/delivery/${encodeURIComponent(operation)}`, {
        expectedStatuses: [404],
        signal: AbortSignal.timeout(5000),
      })
      : await request(`${root}/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: payload.text,
          content: payload.content,
          target: payload.target,
          delivery: payload.nextCheckpoint
            ? "next_checkpoint"
            : "current_turn",
          operation,
          ...(payload.consumeSource ? { consume_source: payload.consumeSource } : {}),
        }),
        signal: AbortSignal.timeout(5000),
      });
    // Absence after a restored outbox means no delivery is confirmed. Do not
    // POST it now: that would target a different turn after a reload.
    if (payload === null && response.status === 404) return settle("unknown");
    for (let attempt = 0; attempt < 32 && Date.now() < deadline; attempt++) {
      if (!response.ok) return settle("unknown");
      const receipt = await apiFetchJson(response) as { status?: string };
      if (
        receipt.status === "injected" || receipt.status === "submitted" ||
        receipt.status === "not_delivered"
      ) {
        return settle(receipt.status);
      }
      if (receipt.status !== "pending") {
        return settle("unknown");
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
      response = await request(
        `${root}/delivery/${encodeURIComponent(operation)}`,
        { signal: AbortSignal.timeout(5000), attempt: attempt + 2, expectedStatuses: [404] },
      );
    }
  } catch {
    // A lost POST response is never evidence that the native effect failed.
  }
  return settle("unknown");
}
