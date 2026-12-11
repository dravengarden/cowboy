import type { ChildPendingInput, PeerWatchInput } from "../protocol";
import { apiFetch, apiFetchJson } from "./httpClient";

export interface PeerWatch {
  sender: string;
  target: string;
  prompt: string;
  kind: "create" | "submit";
  task_id?: string | null;
  started_at_ms: number;
  state: "queued" | "running";
  attention: "approval" | "question" | "offline" | null;
  attention_since_ms?: number;
  last_reminder: { kind: "approval" | "question" | "idle"; at_ms: number } | null;
  preset: string | null;
  provider?: string;
  model?: string | null;
  reasoning?: string | null;
  /** The executor's pending owner inputs (delegated executors only); absent
   *  on Controllers that predate them. */
  inputs?: readonly PeerWatchInput[];
}

export interface PeerWatchSnapshot {
  watches: readonly PeerWatch[];
  child_inputs?: readonly ChildPendingInput[];
}

export async function readPeerWatchSnapshot(
  sessionId: string,
  signal: AbortSignal,
): Promise<PeerWatchSnapshot> {
  const response = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/watches`, {
    signal,
  });
  if ([401, 403, 404, 410].includes(response.status)) return { watches: [] };
  if (!response.ok) throw new Error(`Watch snapshot failed (${response.status})`);
  return (await apiFetchJson(response)) as PeerWatchSnapshot;
}

export async function readPeerWatches(sessionId: string, signal: AbortSignal): Promise<readonly PeerWatch[]> {
  return (await readPeerWatchSnapshot(sessionId, signal)).watches;
}
