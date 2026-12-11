import { apiFetchJson } from "../api/httpClient";
import { useCallback, useEffect, useMemo, useState } from "react";
import { hopQuestionsUrl, type LineageHop } from "../ancestorHistory";
import { fetchLineageExploreQuestionsRaw, fetchLineageHopQuestionsRaw } from "../api/sessionApi";
import type { Envelope } from "../protocol";
import { useStoreSelector } from "../store";
import { useSessionLineage } from "../useSessionLineage";

export interface QuestionSummary {
  id: number;
  title: string;
  ordinal: number;
}

export interface HopPagesState {
  pages: QuestionSummary[];
  nextBeforeSeq: number | null;
  loading: boolean;
}

interface QuestionPagesResponse {
  pages: QuestionSummary[];
  next_before_seq?: number | null;
}

export interface SelectedAncestorPage {
  hop: LineageHop;
  pageId: number;
  title: string;
  events: Envelope[];
  nextAfterSeq: number | null;
  loadingMore: boolean;
}

async function fetchHopQuestions(
  sessionId: string,
  hopId: string,
  beforeSeq?: number,
  signal?: AbortSignal,
): Promise<QuestionPagesResponse | null> {
  try {
    const res = await fetchLineageHopQuestionsRaw(
      hopQuestionsUrl(sessionId, hopId, beforeSeq),
      signal,
    );
    return res.ok ? ((await apiFetchJson(res)) as QuestionPagesResponse) : null;
  } catch {
    return null;
  }
}

function mergeEarlierPages(
  existing: HopPagesState | undefined,
  data: QuestionPagesResponse | null,
): HopPagesState | undefined {
  if (!existing) return undefined;
  if (!data || !Array.isArray(data.pages)) return { ...existing, loading: false };
  const seen = new Set(existing.pages.map((p) => p.id));
  return {
    pages: [...data.pages.filter((p) => !seen.has(p.id)), ...existing.pages],
    nextBeforeSeq: typeof data.next_before_seq === "number" ? data.next_before_seq : null,
    loading: false,
  };
}

async function fetchQuestionPageDetail(
  sessionId: string,
  hopId: string,
  pageId: number,
  afterSeq?: number,
): Promise<{ events: Envelope[]; next_after_seq?: number | null } | null> {
  try {
    const suffix = afterSeq !== undefined ? `?after_seq=${String(afterSeq)}` : "";
    const res = await fetchLineageExploreQuestionsRaw(sessionId, hopId, pageId, suffix);
    return res.ok
      ? ((await apiFetchJson(res)) as { events: Envelope[]; next_after_seq?: number | null })
      : null;
  } catch {
    return null;
  }
}

export function useLineageExploreQuestionsController(sessionId: string) {
  const hasLineage = useStoreSelector((state) => {
    const s = state.sessions.find((entry) => entry.id === sessionId);
    return Boolean(s?.forked_from || s?.continued_from);
  });
  const { lineage } = useSessionLineage(sessionId, hasLineage);
  const eligibleHops = useMemo(
    () =>
      (lineage?.hops ?? []).filter(
        (hop) =>
          hop.before_seq !== null &&
          hop.before_seq > 0 &&
          (hop.history_state === "live" || hop.history_state === "archived"),
      ),
    [lineage?.hops],
  );
  const hopSignature = useMemo(
    () =>
      eligibleHops
        .map((h) => `${h.session_id}:${String(h.edge_version)}:${String(h.before_seq)}`)
        .join("|"),
    [eligibleHops],
  );
  const [byHop, setByHop] = useState<Record<string, HopPagesState>>({});
  const [expandedByHop, setExpandedByHop] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<SelectedAncestorPage | null>(null);

  useEffect(() => {
    if (eligibleHops.length === 0) {
      setByHop({});
      return undefined;
    }
    const controller = new AbortController();
    void Promise.all(
      eligibleHops.map(async (hop) => {
        const data = await fetchHopQuestions(
          sessionId,
          hop.session_id,
          undefined,
          controller.signal,
        );
        if (!data) return null;
        return {
          hopId: hop.session_id,
          pages: Array.isArray(data.pages) ? data.pages : [],
          nextBeforeSeq: typeof data.next_before_seq === "number" ? data.next_before_seq : null,
        };
      }),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const next: Record<string, HopPagesState> = {};
      for (const entry of results) {
        if (entry)
          next[entry.hopId] = {
            pages: entry.pages,
            nextBeforeSeq: entry.nextBeforeSeq,
            loading: false,
          };
      }
      setByHop(next);
    });
    return () => controller.abort();
  }, [hopSignature, sessionId]);

  const loadEarlierForHop = useCallback(
    (hop: LineageHop): void => {
      const current = byHop[hop.session_id];
      if (!current || current.loading || current.nextBeforeSeq === null) return;
      const cursor = current.nextBeforeSeq;
      setByHop((prev) => ({ ...prev, [hop.session_id]: { ...current, loading: true } }));
      void fetchHopQuestions(sessionId, hop.session_id, cursor).then((data) => {
        setByHop((prev) => {
          const updated = mergeEarlierPages(prev[hop.session_id], data);
          return updated ? { ...prev, [hop.session_id]: updated } : prev;
        });
      });
    },
    [byHop, sessionId],
  );

  const openPage = useCallback(
    (hop: LineageHop, page: QuestionSummary): void => {
      void fetchQuestionPageDetail(sessionId, hop.session_id, page.id).then((data) => {
        if (!data || !Array.isArray(data.events)) return;
        setSelected({
          hop,
          pageId: page.id,
          title: page.title,
          events: data.events,
          nextAfterSeq: typeof data.next_after_seq === "number" ? data.next_after_seq : null,
          loadingMore: false,
        });
      });
    },
    [sessionId],
  );

  const loadMoreSelected = useCallback((): void => {
    if (!selected || selected.loadingMore || selected.nextAfterSeq === null) return;
    const { hop, pageId, nextAfterSeq } = selected;
    setSelected((prev) => (prev ? { ...prev, loadingMore: true } : prev));
    void fetchQuestionPageDetail(sessionId, hop.session_id, pageId, nextAfterSeq).then((data) => {
      setSelected((prev) => {
        if (!prev || prev.pageId !== pageId || prev.hop.session_id !== hop.session_id) return prev;
        if (!data || !Array.isArray(data.events)) return { ...prev, loadingMore: false };
        const seen = new Set(prev.events.map((ev) => ev.seq));
        return {
          ...prev,
          events: [...prev.events, ...data.events.filter((ev) => !seen.has(ev.seq))],
          nextAfterSeq: typeof data.next_after_seq === "number" ? data.next_after_seq : null,
          loadingMore: false,
        };
      });
    });
  }, [selected, sessionId]);

  const populatedHops = eligibleHops.filter(
    (hop) => (byHop[hop.session_id]?.pages.length ?? 0) > 0,
  );
  return {
    populatedHops,
    byHop,
    expandedByHop,
    setExpandedByHop,
    selected,
    setSelected,
    loadEarlierForHop,
    openPage,
    loadMoreSelected,
  };
}
