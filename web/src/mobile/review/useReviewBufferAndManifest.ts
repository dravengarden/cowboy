import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useMemo,
} from "react";
import { appendDraftText } from "../../draftStore";
import type { SessionMeta } from "../../protocol";
import {
  CodeApiError,
  type CodeLanguage,
  closeCodeBuffer,
  fetchCodeChanges,
  fetchCodeLanguage,
  fetchCodeManifest,
  isTransientCodeApiStatus,
  openCodeBuffer,
} from "../../review/codeApi";
import { invalidateDiffCache } from "../../review/diffCache";
import { reviewEntryKey } from "../../review/diffNavigationModel";
import { type GitReviewEntry, groupGitChanges, reviewQueue } from "../../review/gitReviewModel";
import { type ReviewBufferMode, reviewBufferMode } from "../../review/ownedReviewBuffer";
import {
  type ReviewQuestion,
  reviewExplainPrompt,
  reviewExplainSessions,
  reviewExplainTitle,
} from "../../review/reviewLineSelection";
import {
  currentReviewMarks,
  type ReviewProgress,
  revisionMatches,
} from "../../review/reviewProgress";
import { setReviewLanguageCapabilities } from "../../review/reviewSettings";
import { forkAvailability, forkSession } from "../../sessionFork";
import { requestPickSession } from "../../sessionPickRequest";
import {
  type mutateMobileReview as mutateReviewState,
  renameSession,
  send,
  trashItems,
} from "../../store";
import { newUuid } from "../../uuid";
import { openMobileProduct } from "../appPagerMotion";
import type { ReviewTarget } from "./DocumentView";
import type { ReviewTabCloseRequest } from "./ReviewBottomChrome";
import { type ReviewTab, reviewTabKey } from "./reviewTabs";

export interface ReviewRepositoryContext {
  project: string;
  branch: string | undefined;
  worktree: string | undefined;
  head: string | undefined;
}

export function useReviewSelectionActions({
  activeSessionId,
  currentSession,
  machineInventories,
  projectCodeCwd,
  sessions,
}: {
  activeSessionId: string | null | undefined;
  currentSession: SessionMeta | undefined;
  machineInventories: Parameters<typeof forkAvailability>[1];
  projectCodeCwd: string | undefined;
  sessions: readonly SessionMeta[];
}) {
  const sendSelectionToAgent = useMemo(() => {
    if (!activeSessionId) return undefined;
    return (message: string): void => {
      appendDraftText(activeSessionId, message);
      openMobileProduct("agent");
    };
  }, [activeSessionId]);

  const explainSource =
    currentSession && forkAvailability(currentSession, machineInventories) !== null
      ? currentSession.id
      : undefined;

  const explainSelection = useMemo(() => {
    if (!explainSource) return undefined;
    return async (path: string, message: string, kind: ReviewQuestion): Promise<void> => {
      // One Explain per session: follow-ups stay in it until the Agent moves
      // on, and then a new fork takes over and the old one goes to Trash.
      const earlier = reviewExplainSessions(sessions, explainSource);
      const fork = await forkSession(explainSource, {
        latestCompleted: true,
        reuse: earlier.at(-1)?.id,
      });
      const reused = earlier.some((session) => session.id === fork.session_id);
      if (!reused) {
        renameSession(fork.session_id, reviewExplainTitle(path));
        // An Explain still answering stays, and the next one clears it.
        if (earlier.length > 0) {
          void trashItems({ sessions: earlier.map((session) => session.id) }).catch(
            () => undefined,
          );
        }
      }
      const prompt = reviewExplainPrompt(message, projectCodeCwd, kind);
      if (
        !send({
          type: "submit",
          session_id: fork.session_id,
          text: prompt,
          cmid: `explain-${crypto.randomUUID()}`,
        })
      ) {
        // Nothing is lost offline: the question waits in the fork's Composer.
        appendDraftText(fork.session_id, prompt);
      }
      requestPickSession(fork.session_id, fork.session ?? undefined);
      openMobileProduct("agent");
    };
  }, [explainSource, projectCodeCwd, sessions]);

  return { sendSelectionToAgent, explainSelection };
}

export function useReviewBufferLease({
  workspaceSessionId,
  leasedPath,
  bufferMode,
  bufferRecoveryRequest,
  dataRevision,
  targetKind,
  setLanguageData,
}: {
  workspaceSessionId: string | undefined;
  leasedPath: string | undefined;
  bufferMode: ReviewBufferMode | undefined;
  bufferRecoveryRequest: number;
  dataRevision: number;
  targetKind: ReviewTarget["kind"];
  setLanguageData: Dispatch<SetStateAction<CodeLanguage | undefined>>;
}): void {
  useEffect(() => {
    if (
      !workspaceSessionId ||
      !leasedPath ||
      !bufferMode ||
      bufferMode === "unavailable" ||
      bufferMode === "owned"
    ) {
      setLanguageData(undefined);
      return undefined;
    }
    const sessionId = workspaceSessionId;
    const path = leasedPath;
    const leaseId = newUuid();
    let released = false;
    let opened = false;
    let openAttempt = 0;
    const retryTimers: number[] = [];
    const release = (): void => {
      if (!opened) return;
      opened = false;
      void closeCodeBuffer(sessionId, path, leaseId).catch(() => undefined);
    };
    const loadLanguage = (): void => {
      void fetchCodeLanguage(sessionId, path)
        .then((value) => {
          if (!released) setLanguageData(value);
        })
        // File rendering remains useful while a language server is cold or
        // unavailable.
        .catch(() => undefined);
    };
    const acquire = (): void => {
      const attempt = openAttempt++;
      void openCodeBuffer(sessionId, path, leaseId)
        .then(() => {
          opened = true;
          if (released) {
            release();
            return;
          }
          loadLanguage();
          // Zed starts an LSP only after the first buffer registration. Keep
          // the source visible immediately, then revalidate after typical warm
          // and cold language-server startup windows.
          retryTimers.push(globalThis.setTimeout(loadLanguage, 8_000));
          retryTimers.push(globalThis.setTimeout(loadLanguage, 30_000));
        })
        .catch((reason) => {
          const status = reason instanceof CodeApiError ? reason.status : undefined;
          if (released || attempt >= 3 || !isTransientCodeApiStatus(status)) return;
          const delay = [1_000, 4_000, 12_000][attempt] ?? 12_000;
          retryTimers.push(globalThis.setTimeout(acquire, delay));
        });
    };
    acquire();
    return () => {
      released = true;
      retryTimers.forEach((timer) => globalThis.clearTimeout(timer));
      setLanguageData(undefined);
      release();
    };
  }, [
    bufferRecoveryRequest,
    dataRevision,
    leasedPath,
    workspaceSessionId,
    bufferMode,
    targetKind,
    setLanguageData,
  ]);
}

export function useReviewManifestSync({
  active,
  workspaceSessionId,
  workspaceIdentity,
  gitComparison,
  manifestRefreshRequest,
  controlPlaneActivity,
  manifestRevision,
  setManifestRefreshRequest,
  setBufferSelection,
  setChangeCount,
  setRepositoryContext,
  setDataRevision,
  setGitQueue,
}: {
  active: boolean;
  workspaceSessionId: string | undefined;
  workspaceIdentity: string | undefined;
  gitComparison: string | null | undefined;
  manifestRefreshRequest: number;
  controlPlaneActivity: string | number;
  manifestRevision: MutableRefObject<string | undefined>;
  setManifestRefreshRequest: Dispatch<SetStateAction<number>>;
  setBufferSelection: Dispatch<
    SetStateAction<{ sessionId: string; mode: ReviewBufferMode } | undefined>
  >;
  setChangeCount: Dispatch<SetStateAction<number>>;
  setRepositoryContext: Dispatch<SetStateAction<ReviewRepositoryContext | undefined>>;
  setDataRevision: Dispatch<SetStateAction<number>>;
  setGitQueue: Dispatch<SetStateAction<GitReviewEntry[]>>;
}): void {
  useEffect(() => {
    if (!active || !workspaceSessionId) return undefined;
    // ACP streams can emit many updates for one tool call. Coalesce them into
    // one filesystem revalidation after the burst instead of repeatedly
    // running git status while text is still streaming.
    const timer = globalThis.setTimeout(() => setManifestRefreshRequest((value) => value + 1), 600);
    return () => globalThis.clearTimeout(timer);
  }, [active, controlPlaneActivity, setManifestRefreshRequest, workspaceSessionId]);

  useEffect(() => {
    if (!active || !workspaceSessionId) return undefined;
    let controller: AbortController | undefined;
    const refreshManifest = (): void => {
      controller?.abort();
      controller = new AbortController();
      const observer = controller;
      void fetchCodeManifest(workspaceSessionId, observer.signal)
        .then((manifest) => {
          if (observer.signal.aborted) return undefined;
          setBufferSelection((current) => ({
            sessionId: workspaceSessionId,
            mode: reviewBufferMode(
              current?.sessionId === workspaceSessionId ? current.mode : undefined,
              manifest.bufferMode,
            ),
          }));
          setChangeCount(manifest.changeCount);
          setRepositoryContext({
            project: manifest.project,
            branch: manifest.branch,
            worktree: manifest.worktree,
            head: manifest.head,
          });
          setReviewLanguageCapabilities(manifest.language);
          const previous = manifestRevision.current;
          manifestRevision.current = manifest.revision;
          if (previous && previous !== manifest.revision) {
            invalidateDiffCache(workspaceSessionId);
            setDataRevision((value) => value + 1);
          }
          return fetchCodeChanges(workspaceSessionId, observer.signal, gitComparison ?? undefined);
        })
        .then((changes) => {
          if (observer.signal.aborted || !changes) return;
          setGitQueue(reviewQueue(groupGitChanges(changes.changes, gitComparison ?? undefined)));
        })
        // The ordinary tree/changes error surfaces remain authoritative.
        .catch(() => undefined);
    };
    refreshManifest();
    // Zed/control-plane activity handles the ordinary fast path. Retain a low
    // frequency check for files changed by shells, editors, or Git outside
    // Matrix, and revalidate immediately when Mobile returns to the foreground.
    const timer = globalThis.setInterval(refreshManifest, 30_000);
    const refreshVisible = (): void => {
      if (document.visibilityState === "visible") refreshManifest();
    };
    document.addEventListener("visibilitychange", refreshVisible);
    globalThis.addEventListener("online", refreshManifest);
    return () => {
      globalThis.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      globalThis.removeEventListener("online", refreshManifest);
      controller?.abort();
    };
  }, [
    active,
    gitComparison,
    manifestRefreshRequest,
    manifestRevision,
    setBufferSelection,
    setChangeCount,
    setDataRevision,
    setGitQueue,
    setRepositoryContext,
    workspaceIdentity,
    workspaceSessionId,
  ]);
}

export function describeTabCloseRequest(
  tabCloseRequest: ReviewTabCloseRequest | undefined,
  tabs: readonly ReviewTab[],
  modeTabs: readonly ReviewTab[],
): { tabCloseTitle: string; tabCloseDetail: string; tabCloseAction: string } {
  const requestedTab =
    tabCloseRequest?.kind === "one"
      ? tabs.find((tab) => reviewTabKey(tab) === tabCloseRequest.key)
      : undefined;
  const tabCloseCount =
    tabCloseRequest?.kind === "others"
      ? modeTabs.filter((tab) => reviewTabKey(tab) !== tabCloseRequest.key && !tab.pinned).length
      : tabCloseRequest?.kind === "all"
        ? modeTabs.length
        : 1;
  const tabCloseTitle =
    tabCloseRequest?.kind === "one"
      ? `Close ${requestedTab?.path.split("/").at(-1) ?? "this tab"}?`
      : tabCloseRequest?.kind === "others"
        ? `Close ${tabCloseCount} other ${tabCloseCount === 1 ? "tab" : "tabs"}?`
        : tabCloseCount === 1
          ? "Close the only open tab?"
          : `Close all ${tabCloseCount} tabs?`;
  const tabCloseDetail =
    tabCloseRequest?.kind === "others"
      ? "Other unpinned tabs will close. Pinned tabs stay open."
      : tabCloseRequest?.kind === "all"
        ? "Every open file tab will close."
        : "This tab will close.";
  const tabCloseAction =
    tabCloseRequest?.kind === "others"
      ? "Close others"
      : tabCloseRequest?.kind === "all"
        ? "Close all"
        : "Close tab";
  return { tabCloseTitle, tabCloseDetail, tabCloseAction };
}

export function useReviewProgressState({
  workspaceSessionId,
  target,
  gitQueue,
  currentRevision,
  reviewProgress,
  setReviewProgress,
  mutateMobileReview,
}: {
  workspaceSessionId: string | undefined;
  target: ReviewTarget;
  gitQueue: readonly GitReviewEntry[];
  currentRevision: string | undefined;
  reviewProgress: ReviewProgress;
  setReviewProgress: Dispatch<SetStateAction<ReviewProgress>>;
  mutateMobileReview: typeof mutateReviewState;
}) {
  const targetReviewKey =
    target.kind === "diff"
      ? reviewEntryKey(target.path, target.scope, target.comparison)
      : undefined;
  // Prefer the live list's fingerprint: it tracks the file, not one diff page.
  const targetFingerprint =
    target.kind === "diff"
      ? gitQueue.find(
          (entry) =>
            reviewEntryKey(entry.change.path, entry.scope, entry.comparison) === targetReviewKey,
        )?.change.fingerprint
      : undefined;
  const reviewMark = targetFingerprint ?? currentRevision;
  const targetIsReviewed = targetReviewKey
    ? revisionMatches(reviewProgress, targetReviewKey, reviewMark)
    : false;
  const reviewedMarks = useMemo(
    () =>
      currentReviewMarks(
        reviewProgress,
        gitQueue.map((entry) => ({
          key: reviewEntryKey(entry.change.path, entry.scope, entry.comparison),
          fingerprint: entry.change.fingerprint,
        })),
      ),
    [gitQueue, reviewProgress],
  );

  useEffect(() => {
    if (
      !workspaceSessionId ||
      !targetReviewKey ||
      !reviewMark ||
      reviewProgress[targetReviewKey] === undefined ||
      targetIsReviewed
    ) {
      return;
    }
    const next = { ...reviewProgress };
    delete next[targetReviewKey];
    setReviewProgress(next);
    mutateMobileReview(workspaceSessionId, "markReviewed", {
      key: targetReviewKey,
      revision: null,
    });
  }, [
    mutateMobileReview,
    reviewMark,
    reviewProgress,
    setReviewProgress,
    targetIsReviewed,
    targetReviewKey,
    workspaceSessionId,
  ]);

  const toggleReviewed = (): void => {
    if (!targetReviewKey || !reviewMark || !workspaceSessionId) return;
    const next = { ...reviewProgress };
    if (targetIsReviewed) delete next[targetReviewKey];
    else next[targetReviewKey] = reviewMark;
    setReviewProgress(next);
    mutateMobileReview(workspaceSessionId, "markReviewed", {
      key: targetReviewKey,
      revision: targetIsReviewed ? null : reviewMark,
    });
  };

  return { targetIsReviewed, reviewedMarks, toggleReviewed };
}
