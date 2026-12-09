import { useEffect, useRef } from "react";
import { revealEditorLine } from "./reviewEditorSelection";
import type { ReviewWorkbench } from "./useReviewWorkbench";

export type SourceRef = { sessionId: string; path: string; line?: number; request?: number };
export function useSourceRef(
  review: ReviewWorkbench,
  source: SourceRef | undefined,
  onReveal: () => void,
) {
  const live = useRef({ review, onReveal });
  live.current = { review, onReveal };
  const ready = review.target?.own && review.target.sessionId === source?.sessionId;
  const sessionId = source?.sessionId;
  const path = source?.path;
  const line = source?.line;
  const request = source?.request;
  useEffect(() => {
    if (!ready || !path) return;
    live.current.onReveal();
    live.current.review.placeSource(path, line);
    const editor = live.current.review.editor.current;
    if (
      line !== undefined &&
      editor &&
      live.current.review.document?.kind === "source" &&
      live.current.review.document.path === path
    )
      revealEditorLine(editor, line);
  }, [ready, sessionId, path, line, request]);
}
