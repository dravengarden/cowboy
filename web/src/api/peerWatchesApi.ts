import { apiFetch } from "./httpClient";

export interface PeerWatch {
  sender: string;
  target: string;
  prompt: string;
  kind: "create" | "submit";
  started_at_ms: number;
  state: "queued" | "running";
  attention: "approval" | "question" | null;
  last_reminder: { kind: "approval" | "question" | "idle"; at_ms: number } | null;
  preset: string | null;
}

export async function readPeerWatches(
  sessionId: string,
  signal: AbortSignal,
): Promise<readonly PeerWatch[]> {
  const response = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/watches`, {
    signal,
  });
  if (!response.ok) return [];
  const body = (await response.json()) as { watches: PeerWatch[] };
  return body.watches;
}
