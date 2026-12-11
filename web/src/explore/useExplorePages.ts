import { apiFetch, apiFetchJson } from "../api/httpClient";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Envelope, Status } from "../protocol";
import type { TranscriptProps } from "../Transcript";
import { setSticky } from "../stickyStore";
import { type QueuedMessage, useStoreSelector } from "../store";
import {
  type ExploreSessionState,
  navigateExplorePage,
  reconcileExplorePageIdentities,
  resolveExploreFollowUp,
  resolveProjectionAnchor,
  revealSubmittedExplorePage,
  setExplorePage,
  useExploreSessionState,
} from "./exploreStore";
import {
  newlySubmittedQuestionPage,
  projectQuestionPages,
  reconcileOptimisticPageState,
} from "./optimisticPages";
import {
  groupQuestionPages,
  pageContainingItemKey,
  type QuestionPage,
} from "./questionPages";
import {
  nextFollowedTailPage,
  shouldAdoptLoadedPage,
} from "./retainedPage";

const EMPTY_PENDING_QUESTIONS: QueuedMessage[] = [];

export interface QuestionPageSummary {
  id: string;
  title: string;
  ordinal: number;
}

export function useQuestionPageIndex(
  sessionId: string,
  revisionKey: string | undefined,
): {
  data: {
    total: number;
    exact: boolean;
    pages: QuestionPageSummary[];
    nextBeforeSeq: number | null;
  } | null;
  loading: boolean;
  loadingEarlier: boolean;
  loadEarlier: () => Promise<void>;
} {
  const [state, setState] = useState<{
    data: {
      total: number;
      exact: boolean;
      pages: QuestionPageSummary[];
      nextBeforeSeq: number | null;
    } | null;
    loading: boolean;
    loadingEarlier: boolean;
    sessionId: string;
  }>({ data: null, loading: true, loadingEarlier: false, sessionId });
  const data = state.sessionId === sessionId ? state.data : null;
  useEffect(() => {
    const controller = new AbortController();
    setState((current) => ({
      data: current.sessionId === sessionId ? current.data : null,
      loading: true,
      loadingEarlier: false,
      sessionId,
    }));
    void apiFetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/question-pages`,
      { signal: controller.signal },
    )
      .then((response) => {
        if (!response.ok) {
          throw new Error(`question pages: ${String(response.status)}`);
        }
        return apiFetchJson(response) as Promise<{
          total: number;
          exact: boolean;
          pages: Array<{ id: number; title: string; ordinal: number }>;
          next_before_seq: number | null;
        }>;
      })
      .then((next) =>
        setState({
          data: {
            total: next.total,
            exact: next.exact,
            pages: next.pages.map((page) => ({ ...page, id: String(page.id) })),
            nextBeforeSeq: next.next_before_seq,
          },
          loading: false,
          loadingEarlier: false,
          sessionId,
        })
      )
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Failed to load exact question page count", error);
          setState((current) => ({
            ...current,
            loading: false,
          }));
        }
      });
    return () => controller.abort();
  }, [sessionId, revisionKey]);
  const loadEarlier = useCallback(async (): Promise<void> => {
    const cursor = data?.nextBeforeSeq;
    if (cursor === null || cursor === undefined || state.loadingEarlier) return;
    setState((current) => ({ ...current, loadingEarlier: true }));
    try {
      const response = await apiFetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/question-pages?limit=64&before=${String(cursor)}`,
      );
      if (!response.ok) throw new Error(`question pages: ${String(response.status)}`);
      const next = (await apiFetchJson(response)) as {
        total: number;
        exact: boolean;
        pages: Array<{ id: number; title: string; ordinal: number }>;
        next_before_seq: number | null;
      };
      setState((current) => {
        if (current.sessionId !== sessionId || !current.data) return current;
        const existing = new Set(current.data.pages.map((page) => page.id));
        const earlier = next.pages
          .map((page) => ({ ...page, id: String(page.id) }))
          .filter((page) => !existing.has(page.id));
        return {
          ...current,
          loadingEarlier: false,
          data: {
            total: next.total,
            exact: next.exact,
            pages: [...earlier, ...current.data.pages],
            nextBeforeSeq: next.next_before_seq,
          },
        };
      });
    } catch (error) {
      console.warn("Failed to load earlier question titles", error);
      setState((current) => ({ ...current, loadingEarlier: false }));
    }
  }, [data?.nextBeforeSeq, sessionId, state.loadingEarlier]);
  return {
    data,
    loading: state.loading || state.sessionId !== sessionId,
    loadingEarlier: state.loadingEarlier && state.sessionId === sessionId,
    loadEarlier,
  };
}

export interface ExploreTranscriptProps {
  sessionId: string;
  timeline: Envelope[];
  status: Status;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  cwd: string;
  loading: boolean;
  connected: boolean;
  topInset?: string | undefined;
  bottomInset?: string | undefined;
  onScrollableChange?: ((scrollable: boolean) => void) | undefined;
  desktop: boolean;
  viewportOverlay?: TranscriptProps["viewportOverlay"];
  desktopMessageJump?: TranscriptProps["desktopMessageJump"];
}

export function usePageProjection(sessionId: string, timeline: Envelope[]): {
  pages: QuestionPage[];
  state: ExploreSessionState;
} {
  const pending = useStoreSelector((snapshot) =>
    snapshot.optimisticMessages.get(sessionId) ?? EMPTY_PENDING_QUESTIONS
  );
  const savedState = useExploreSessionState(sessionId);
  const { pages, aliases } = useMemo(
    () => projectQuestionPages(timeline, pending),
    [timeline, pending],
  );
  const pageIds = useMemo(() => new Set(pages.map((page) => page.id)), [pages]);
  const state = useMemo(
    () => reconcileOptimisticPageState(savedState, aliases, pageIds),
    [savedState, aliases, pageIds],
  );
  useLayoutEffect(() => {
    reconcileExplorePageIdentities(sessionId, aliases, pageIds);
  }, [sessionId, aliases, pageIds]);
  return { pages, state };
}

export function usePages(
  sessionId: string,
  timeline: Envelope[],
): {
  pages: QuestionPage[];
  current: QuestionPage | null;
  currentIndex: number;
  state: ExploreSessionState;
  select: (id: string) => void;
  navigate: (id: string) => void;
} {
  const { pages: basePages, state } = usePageProjection(sessionId, timeline);
  const {
    pageId,
    pageParents,
    followTailRequested,
    pendingFollowUp,
    transitionAnchorKey,
  } = state;
  useLayoutEffect(() => {
    if (pendingFollowUp) {
      resolveExploreFollowUp(sessionId, basePages.map((page) => page.id));
    }
  }, [basePages, pendingFollowUp, sessionId]);
  const pages = useMemo(
    () => groupQuestionPages(basePages, pageParents),
    [basePages, pageParents],
  );
  const previousPagesRef = useRef({ sessionId, ids: basePages.map((page) => page.id) });
  const submittedPageId = previousPagesRef.current.sessionId === sessionId &&
      state.projection === "explore"
    ? newlySubmittedQuestionPage(previousPagesRef.current.ids, basePages, pendingFollowUp !== null)
    : null;
  useLayoutEffect(() => {
    previousPagesRef.current = { sessionId, ids: basePages.map((page) => page.id) };
    if (submittedPageId !== null) revealSubmittedExplorePage(sessionId, submittedPageId);
  }, [sessionId, basePages, submittedPageId]);
  const tailPageId = pages.at(-1)?.id ?? null;
  const previousTailPageIdRef = useRef<string | null>(tailPageId);
  useEffect(() => {
    const previousTailPageId = previousTailPageIdRef.current;
    previousTailPageIdRef.current = tailPageId;
    const nextPageId = nextFollowedTailPage(
      pageId,
      previousTailPageId,
      tailPageId,
      pendingFollowUp !== null,
    );
    if (nextPageId !== null) setExplorePage(sessionId, nextPageId);
  }, [pageId, pendingFollowUp, sessionId, tailPageId]);
  const transitionPage = pageContainingItemKey(pages, transitionAnchorKey);
  const selectedPageId = submittedPageId ?? transitionPage?.id ?? pageId;
  const selectedIndex = selectedPageId
    ? pages.findIndex((page) => page.id === selectedPageId)
    : -1;
  const currentIndex = selectedIndex >= 0
    ? selectedIndex
    : Math.max(0, pages.length - 1);
  const current = pages[currentIndex] ?? null;

  useEffect(() => {
    if (transitionAnchorKey && current) {
      resolveProjectionAnchor(sessionId, current.id);
      return;
    }
    const currentId = current?.id ?? null;
    // A retained page can be outside the bounded live timeline while its title
    // is already known. Do not overwrite that durable selection with the newest
    // loaded page during the short lazy-load window.
    if (
      !followTailRequested &&
      currentId !== null &&
      shouldAdoptLoadedPage(
        pageId,
        currentId,
        pages.map((page) => page.id),
      )
    ) {
      setExplorePage(sessionId, currentId);
    }
  }, [
    current?.id,
    followTailRequested,
    pageId,
    pages,
    sessionId,
    transitionAnchorKey,
  ]);

  return {
    pages,
    current,
    currentIndex,
    state,
    select: (id: string): void => {
      setSticky(sessionId, false);
      navigateExplorePage(sessionId, id);
    },
    navigate: (id: string): void => {
      setSticky(sessionId, false);
      navigateExplorePage(sessionId, id);
    },
  };
}


