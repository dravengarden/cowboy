import type { PeerWatchInput } from "../protocol";
import { apiFetch } from "./httpClient";

export interface PeerWatch {
  sender: string;
  target: string;
  prompt: string;
  kind: "create" | "submit";
  task_id?: string | null;
  started_at_ms: number;
  state: "queued" | "running";
  attention: "approval" | "question" | "offline" | null;
  last_reminder: { kind: "approval" | "question" | "idle"; at_ms: number } | null;
  preset: string | null;
  /** The executor's pending owner inputs (delegated executors only); absent
   *  on Controllers that predate them. */
  inputs?: readonly PeerWatchInput[];
}

export async function readPeerWatches(
  sessionId: string,
  signal: AbortSignal,
): Promise<readonly PeerWatch[]> {
  const response = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/watches`, {
    signal,
  });
  if ([401, 403, 404, 410].includes(response.status)) return [];
  if (!response.ok) throw new Error(`Watch snapshot failed (${response.status})`);
  const body = (await response.json()) as { watches: PeerWatch[] };
  return body.watches;
}
