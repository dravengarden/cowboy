import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { readReviewSettings, subscribeReviewSettings } from "../../review/reviewSettings";
import type { mutateMobileReview as mutateReviewState } from "../../store";
import { captureTextScrollAnchor, type TextScrollAnchor } from "./documentRefreshModel";
import type { ReviewTarget } from "./documentViewTypes";
import { restoreReviewScrollTop } from "./reviewScrollPosition";

export interface UseDocumentScrollRestorationInput {
  sessionId: string;
  target: Exclude<ReviewTarget, { kind: "changes" }>;
  revision: string | undefined;
  loadedPath: string | undefined;
  loading: boolean;
  error: number | "network" | undefined;
  text: string;
  markdownPreview: boolean;
  previewKind: string;
  mediaPreview: boolean;
  softWrap: boolean;
  outerScrollKey: string;
  previewAnchor: { path: string; hash: string; id: number } | undefined;
  readScrollPosition: (key: string) => unknown;
  rememberScrollPosition: (key: string, top: number) => void;
  onVisibleSourceLine: (line: number) => void;
  mutateMobileReview: typeof mutateReviewState;
}

function useVisibleLinePersistence(args: {
  sessionId: string;
  target: Exclude<ReviewTarget, { kind: "changes" }>;
  revision: string | undefined;
  onVisibleSourceLine: (line: number) => void;
  mutateMobileReview: typeof mutateReviewState;
}): (line: number) => void {
  const { sessionId, target, revision, onVisibleSourceLine, mutateMobileReview } = args;
  const positionTimer = useRef<number | undefined>(undefined);
  const pendingPosition = useRef<number | undefined>(undefined);
  const persistVisibleLine = useCallback(
    (line: number): void => {
      if (target.kind !== "source") return;
      onVisibleSourceLine(line);
      pendingPosition.current = line;
      if (positionTimer.current !== undefined) {
        globalThis.clearTimeout(positionTimer.current);
      }
      positionTimer.current = globalThis.setTimeout(() => {
        const pendingLine = pendingPosition.current;
        positionTimer.current = undefined;
        pendingPosition.current = undefined;
        if (pendingLine === undefined) return;
        mutateMobileReview(sessionId, "setPosition", {
          path: target.path,
          line: pendingLine,
          revision: revision ?? null,
        });
      }, 500);
    },
    [onVisibleSourceLine, revision, sessionId, target],
  );

  useEffect(() => {
    return () => {
      if (positionTimer.current !== undefined) {
        globalThis.clearTimeout(positionTimer.current);
        positionTimer.current = undefined;
      }
      const line = pendingPosition.current;
      pendingPosition.current = undefined;
      if (target.kind === "source" && line !== undefined) {
        mutateMobileReview(sessionId, "setPosition", {
          path: target.path,
          line,
          revision: revision ?? null,
        });
      }
    };
  }, [revision, sessionId, target]);

  return persistVisibleLine;
}

export function useDocumentScrollRestoration(input: UseDocumentScrollRestorationInput) {
  const {
    sessionId,
    target,
    revision,
    loadedPath,
    loading,
    error,
    text,
    markdownPreview,
    previewKind,
    mediaPreview,
    softWrap,
    outerScrollKey,
    previewAnchor,
    readScrollPosition,
    rememberScrollPosition,
    onVisibleSourceLine,
    mutateMobileReview,
  } = input;
  const outerScrollRef = useRef<HTMLDivElement>(null);
  const outerRestoreFrame = useRef(0);
  const appliedOuterRestore = useRef<string | undefined>(undefined);
  const outerScrollable = markdownPreview || previewKind === "mermaid" || mediaPreview || softWrap;
  const outerAnchor = useRef<TextScrollAnchor | undefined>(undefined);
  // Toggling Markdown wrap reflows every code block and table. The store
  // notifies synchronously, before React replaces the old layout, so the
  // reading anchor is captured here and restored after the reflow below.
  const markdownPreviewRef = useRef(markdownPreview);
  markdownPreviewRef.current = markdownPreview;
  useEffect(() => {
    let wrap = readReviewSettings().markdownSoftWrap;
    return subscribeReviewSettings(() => {
      const next = readReviewSettings().markdownSoftWrap;
      if (next === wrap) return;
      wrap = next;
      const scroller = outerScrollRef.current;
      if (!markdownPreviewRef.current || !scroller) return;
      outerAnchor.current = captureTextScrollAnchor(scroller);
    });
  }, []);
  // A `#heading` may arrive before the file it belongs to has loaded (a
  // cross-file `other.md#section`), so the scroll waits for THIS document to be
  // the one asked for and for its text to be on screen. Consumed by id, so the
  // same anchor tapped twice still scrolls.
  const appliedAnchor = useRef(0);
  useLayoutEffect(() => {
    if (
      !previewAnchor ||
      !markdownPreview ||
      previewAnchor.path !== target.path ||
      loadedPath !== target.path ||
      appliedAnchor.current === previewAnchor.id
    )
      return undefined;
    const frame = globalThis.requestAnimationFrame(() => {
      const scroller = outerScrollRef.current;
      const heading = scroller?.querySelector<HTMLElement>(
        `[id="${CSS.escape(previewAnchor.hash)}"]`,
      );
      if (!scroller || !heading) return;
      appliedAnchor.current = previewAnchor.id;
      // Position by measurement rather than scrollIntoView: the preview lives
      // inside the peek compositor, and scrollIntoView on iOS may scroll an
      // ancestor instead, dragging the whole workspace sideways.
      const top =
        scroller.scrollTop +
        heading.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        12;
      scroller.scrollTop = Math.max(0, top);
      rememberScrollPosition(outerScrollKey, scroller.scrollTop);
    });
    return () => globalThis.cancelAnimationFrame(frame);
  }, [
    loadedPath,
    markdownPreview,
    outerScrollKey,
    previewAnchor,
    rememberScrollPosition,
    target.path,
    text,
  ]);

  useLayoutEffect(() => {
    if (
      !outerScrollable ||
      loading ||
      error ||
      loadedPath !== target.path ||
      appliedOuterRestore.current === outerScrollKey
    )
      return undefined;
    globalThis.cancelAnimationFrame(outerRestoreFrame.current);
    outerRestoreFrame.current = globalThis.requestAnimationFrame(() => {
      const element = outerScrollRef.current;
      if (!element || appliedOuterRestore.current === outerScrollKey) return;
      appliedOuterRestore.current = outerScrollKey;
      const restored = restoreReviewScrollTop(element, readScrollPosition(outerScrollKey));
      rememberScrollPosition(outerScrollKey, restored);
    });
    return () => globalThis.cancelAnimationFrame(outerRestoreFrame.current);
  }, [
    error,
    loadedPath,
    loading,
    outerScrollKey,
    outerScrollable,
    readScrollPosition,
    rememberScrollPosition,
    target.path,
    text,
  ]);

  const persistVisibleLine = useVisibleLinePersistence({
    sessionId,
    target,
    revision,
    onVisibleSourceLine,
    mutateMobileReview,
  });
  return {
    outerScrollRef,
    appliedOuterRestore,
    outerScrollable,
    outerAnchor,
    persistVisibleLine,
  };
}
