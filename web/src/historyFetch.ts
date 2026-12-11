import { apiFetch, apiFetchJson } from "./api/httpClient";
import { networkLoad } from "./networkUiTelemetry";
// Version-scoped immutable HTTP history-page fetcher shared by transcript
// scrollback and reconnect gap-fill.
import type { Envelope } from "./protocol";

export const HISTORY_FETCH_TIMEOUT_MS = 6_000;
export const SNAPSHOT_GAP_FILL_PAGES = 32;

export interface HistoryPage {
  events: Envelope[];
  next_before_seq: number | null;
  reached_start: boolean;
}

export function historyPageUrl(
  sessionId: string,
  beforeSeq: number,
  version: string,
): string {
  return `/api/history/${encodeURIComponent(sessionId)}?before_seq=${String(beforeSeq)}&v=${encodeURIComponent(version)}`;
}

export async function fetchHistoryPage(
  sessionId: string,
  beforeSeq: number,
  version: string,
  signal?: AbortSignal,
): Promise<HistoryPage | null> {
  const started = performance.now();
  try {
    const res = await apiFetch(
      historyPageUrl(sessionId, beforeSeq, version),
      signal === undefined ? undefined : { signal },
    );
    if (!res.ok) { networkLoad(sessionId, "history_page", started, false, { kind: "history", before_seq: beforeSeq, status: res.status }); return null; }
    const page = (await apiFetchJson(res)) as HistoryPage;
    networkLoad(sessionId, "history_page", started, true, { kind: "history", before_seq: beforeSeq, status: res.status, event_count: page.events.length });
    return page;
  } catch {
    if (!signal?.aborted) networkLoad(sessionId, "history_page", started, false, { kind: "history", before_seq: beforeSeq });
    return null;
  }
}

export async function fetchPreviousQuestionPage(
  sessionId: string,
  beforeSeq: number,
  version: string,
): Promise<HistoryPage | null> {
  const started = performance.now();
  try {
    const res = await apiFetch(
      `/api/history/${encodeURIComponent(sessionId)}?before_seq=${String(beforeSeq)}&question_page=true&v=${encodeURIComponent(version)}`,
    );
    if (!res.ok) { networkLoad(sessionId, "history_page", started, false, { kind: "previous_question", before_seq: beforeSeq, status: res.status }); return null; }
    const page = (await apiFetchJson(res)) as HistoryPage;
    networkLoad(sessionId, "history_page", started, true, { kind: "previous_question", before_seq: beforeSeq, status: res.status, event_count: page.events.length });
    return page;
  } catch {
    networkLoad(sessionId, "history_page", started, false, { kind: "previous_question" });
    return null;
  }
}

export async function fetchQuestionPage(
  sessionId: string,
  pageId: string,
  version: string,
): Promise<{ events: Envelope[] } | null> {
  const started = performance.now();
  try {
    const response = await apiFetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/question-pages/${encodeURIComponent(pageId)}?v=${encodeURIComponent(version)}`,
      // The newest page may still be growing. Never let WebKit reuse a partial
      // response captured between the user prompt and the agent answer.
      { cache: "no-store" },
    );
    if (!response.ok) { networkLoad(sessionId, "history_page", started, false, { kind: "question", status: response.status }); return null; }
    const page = (await apiFetchJson(response)) as { events: Envelope[] };
    networkLoad(sessionId, "history_page", started, true, { kind: "question", status: response.status, event_count: page.events.length });
    return page;
  } catch {
    networkLoad(sessionId, "history_page", started, false, { kind: "question" });
    return null;
  }
}
