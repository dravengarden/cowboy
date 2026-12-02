import { useEffect, useRef } from "react";
import {
  CodeApiError,
  fetchCodeFile,
  isTransientCodeApiStatus,
  shouldCloseUnavailableSource,
} from "../../review/codeApi";
import { loadCodeDiff } from "../../review/diffCache";
import type { useReviewSettings } from "../../review/reviewSettings";
import { mutateMobileReview } from "../../store";
import {
  DOCUMENT_REFRESH_RESUME_GRACE_MS,
  documentRefreshDecision,
} from "./documentRefreshModel";
import type {
  LoadedReviewDocument,
  PendingDocumentUpdate,
  ReviewTarget,
} from "./DocumentView";
import type { ReviewPreviewKind } from "./reviewPreview";

function useReconnectErrorRecovery({
  error,
  fileRetry,
  setError,
  setReloadKey,
}: {
  error: number | "network" | undefined;
  fileRetry: React.MutableRefObject<{ count: number }>;
  setError: React.Dispatch<React.SetStateAction<number | "network" | undefined>>;
  setReloadKey: React.Dispatch<React.SetStateAction<number>>;
}): void {
  // A remote Machine or its adapter can reconnect after the bounded initial
  // retries. Recover the preserved tab when the app becomes usable again so a
  // transient outage never leaves Code Review stuck behind a manual button.
  useEffect(() => {
    if (!error) return undefined;
    const retry = (): void => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      fileRetry.current.count = 0;
      setError(undefined);
      setReloadKey((value) => value + 1);
    };
    globalThis.addEventListener("online", retry);
    globalThis.addEventListener("pageshow", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      globalThis.removeEventListener("online", retry);
      globalThis.removeEventListener("pageshow", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [error]);

}

export function useDocumentBackgroundRefresh({
  sessionId,
  target,
  settings,
  mediaPreview,
  previewKind,
  dataRevision,
  refreshRetry,
  setRefreshRetry,
  reading,
  readingRef,
  autoApplyUntil,
  pendingRef,
  documentState,
  applyInPlace,
  fileRetry,
  error,
  setError,
  setPendingUpdate,
  setReloadKey,
}: {
  sessionId: string;
  target: Exclude<ReviewTarget, { kind: "changes" }>;
  settings: ReturnType<typeof useReviewSettings>;
  mediaPreview: boolean;
  previewKind: ReviewPreviewKind;
  dataRevision: number;
  refreshRetry: number;
  setRefreshRetry: React.Dispatch<React.SetStateAction<number>>;
  reading: boolean;
  readingRef: React.MutableRefObject<boolean>;
  autoApplyUntil: React.MutableRefObject<number>;
  pendingRef: React.MutableRefObject<PendingDocumentUpdate | undefined>;
  documentState: React.MutableRefObject<{
    loading: boolean;
    error: number | "network" | undefined;
    loadedPath: string | undefined;
    revision: string | undefined;
    text: string;
  }>;
  applyInPlace: React.MutableRefObject<(result: LoadedReviewDocument) => void>;
  fileRetry: React.MutableRefObject<{ count: number }>;
  error: number | "network" | undefined;
  setError: React.Dispatch<React.SetStateAction<number | "network" | undefined>>;
  setPendingUpdate: React.Dispatch<React.SetStateAction<PendingDocumentUpdate | undefined>>;
  setReloadKey: React.Dispatch<React.SetStateAction<number>>;
}): void {
  // A worktree revision covers every file. Revalidate THIS document in the
  // background and only touch the screen when its own revision changed.
  const handledRefresh = useRef(`${dataRevision}:0`);
  const refreshRetries = useRef({ dataRevision, count: 0 });
  useEffect(() => {
    const key = `${dataRevision}:${refreshRetry}`;
    if (handledRefresh.current === key) return undefined;
    handledRefresh.current = key;
    if (refreshRetries.current.dataRevision !== dataRevision) {
      refreshRetries.current = { dataRevision, count: 0 };
    }
    const current = documentState.current;
    if (
      mediaPreview || current.loading || current.error !== undefined ||
      current.loadedPath !== target.path
    ) {
      setReloadKey((value) => value + 1);
      return undefined;
    }
    const controller = new AbortController();
    const diffTarget = target.kind === "diff" ? target : undefined;
    const request = diffTarget && previewKind !== "mermaid"
      ? loadCodeDiff(
        sessionId,
        diffTarget.path,
        settings.contextLines,
        settings.showWhitespaceChanges,
        diffTarget.scope,
        diffTarget.comparison,
        controller.signal,
      )
      : fetchCodeFile(sessionId, target.path, controller.signal);
    const unseen = (): boolean =>
      !readingRef.current || performance.now() < autoApplyUntil.current;
    void request.then((result) => {
      if (controller.signal.aborted) return;
      const decision = documentRefreshDecision({
        currentRevision: documentState.current.revision,
        nextRevision: result.revision,
        currentText: documentState.current.text,
        nextText: result.text,
        reading: readingRef.current,
        now: performance.now(),
        autoApplyUntil: autoApplyUntil.current,
      });
      if (decision === "ignore") setPendingUpdate(undefined);
      else if (decision === "apply") applyInPlace.current(result);
      else setPendingUpdate({ kind: "content", result });
    }).catch((reason) => {
      if (controller.signal.aborted) return;
      if (reason instanceof DOMException && reason.name === "AbortError") {
        return;
      }
      const status = reason instanceof CodeApiError ? reason.status : undefined;
      if (shouldCloseUnavailableSource(target.kind, status)) {
        if (unseen()) {
          mutateMobileReview(sessionId, "close", { path: target.path });
        } else {
          setPendingUpdate({ kind: "removed" });
        }
        return;
      }
      // Keep the current snapshot on screen. A snapshot race or reconnect
      // retries briefly; the next worktree change revalidates again.
      if (
        isTransientCodeApiStatus(status) && refreshRetries.current.count < 2
      ) {
        refreshRetries.current.count += 1;
        const delay = refreshRetries.current.count === 1 ? 400 : 1_200;
        globalThis.setTimeout(() => {
          if (!controller.signal.aborted) {
            setRefreshRetry((value) => value + 1);
          }
        }, delay);
      }
    });
    return () => controller.abort();
  }, [dataRevision, refreshRetry]);

  useEffect(() => {
    const wasReading = readingRef.current;
    readingRef.current = reading;
    if (reading) {
      // Returning to Review revalidates at once; that change was never seen.
      if (!wasReading) {
        autoApplyUntil.current = performance.now() +
          DOCUMENT_REFRESH_RESUME_GRACE_MS;
      }
      return;
    }
    const pending = pendingRef.current;
    if (!pending) return;
    if (pending.kind === "removed") {
      mutateMobileReview(sessionId, "close", { path: target.path });
    } else {
      applyInPlace.current(pending.result);
    }
  }, [reading]);

  useReconnectErrorRecovery({ error, fileRetry, setError, setReloadKey });

}
