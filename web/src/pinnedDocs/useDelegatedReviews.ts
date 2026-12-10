import { useEffect, useState } from "react";
import {
  fetchDelegatedReviews,
  type DelegatedChildReviews,
} from "../api/pinnedDocsApi";

const EMPTY: DelegatedChildReviews[] = [];

/** Lazy-loaded read-only projection of direct delegated children's pinned
 * review documents for a Planner session. Never polls and never mutates the
 * Planner's own `active_spec_id`. */
export function useDelegatedReviews(plannerSessionId: string | undefined) {
  const [state, setState] = useState<{
    plannerId: string;
    children: DelegatedChildReviews[];
  }>();

  useEffect(() => {
    if (!plannerSessionId) return;
    const abort = new AbortController();
    void fetchDelegatedReviews(plannerSessionId, abort.signal)
      .then((response) => {
        if (!abort.signal.aborted) {
          setState({ plannerId: plannerSessionId, children: response.children });
        }
      })
      .catch(() => {});
    return () => abort.abort();
  }, [plannerSessionId]);

  const children = state && state.plannerId === plannerSessionId ? state.children : EMPTY;
  const pendingCount = children.reduce((sum, child) => sum + child.pending_feedback_count, 0);
  const docs = children.flatMap((child) =>
    child.docs.map((doc) => ({
      child,
      doc,
    })),
  );
  return { children, docs, pendingCount };
}
