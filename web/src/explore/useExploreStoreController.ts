import type { Envelope } from "../protocol";
import {
  isQuestionPageLoaded,
  loadPreviousQuestionPage,
  loadQuestionPage,
  useStoreSelector,
} from "../store";

const EMPTY_TIMELINE: Envelope[] = [];

export function useExploreSurfaceStore(sessionId: string) {
  return useStoreSelector(
    (snapshot) => {
      const s = snapshot.sessions.find((e) => e.id === sessionId);
      return {
        pagination: snapshot.pagination.get(sessionId),
        hasLineage: Boolean(s?.forked_from || s?.continued_from),
      };
    },
    (a, b) => a.pagination === b.pagination && a.hasLineage === b.hasLineage,
  );
}

export function useExploreMobileDockStore(sessionId: string) {
  const timeline = useStoreSelector(
    (snapshot) => snapshot.timelines.get(sessionId) ?? EMPTY_TIMELINE,
  );
  const pagination = useStoreSelector((snapshot) => snapshot.pagination.get(sessionId));
  return { timeline, pagination };
}

export { isQuestionPageLoaded, loadPreviousQuestionPage, loadQuestionPage };
