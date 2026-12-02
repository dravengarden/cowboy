import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { importantHaptic, navigationHaptic } from "../../haptic";
import type { SessionMeta } from "../../protocol";
import type { GitCommitSummary } from "../../review/codeApi";
import type { GitReviewEntry } from "../../review/gitReviewModel";
import { type mutateMobileReview as mutateReviewState, notify } from "../../store";
import type { CodeRevealRange } from "./CodeViewer";
import type { ReviewTarget, SymbolPoint, SymbolRestoreRequest } from "./DocumentView";
import type { ReviewTabCloseRequest } from "./ReviewBottomChrome";
import { resolveReviewLink } from "./reviewLinkTarget";
import { isMarkdownReviewPath } from "./reviewMarkdown";
import type { ReviewMode } from "./reviewMode";
import {
  adjacentReviewTabAfterClose,
  closeAllReviewTabs,
  closeOtherReviewTabs,
  closeReviewTab,
  openReviewTab,
  reorderReviewTabs,
  retainChangedDiffTabs,
  type ReviewTab,
  reviewTabKey,
  toggleReviewTabPin,
} from "./reviewTabs";

export type CodeNavigationEntry = Extract<ReviewTarget, { kind: "source" }> & {
  symbol?: SymbolPoint;
  navigationRange?: Omit<CodeRevealRange, "id">;
};

export interface ReviewNavigationStatePorts {
  mode: ReviewMode;
  target: ReviewTarget;
  commitTarget: { commit: GitCommitSummary; path?: string } | undefined;
  workspace: { sessionId: string; cwd?: string } | null | undefined;
  currentSession: SessionMeta | undefined;
  explicitProjectContext: unknown;
  directoryValue: string | null | undefined;
  tabs: ReviewTab[];
  gitQueue: GitReviewEntry[];
  tabCloseRequest: ReviewTabCloseRequest | undefined;
  navigationHistory: CodeNavigationEntry[];
  navigationForwardHistory: CodeNavigationEntry[];
  currentSymbol: MutableRefObject<SymbolPoint | undefined>;
  currentVisibleLine: MutableRefObject<number | undefined>;
  currentNavigationFrame: MutableRefObject<CodeNavigationEntry | undefined>;
  symbolRestoreId: MutableRefObject<number>;
  revealRangeId: MutableRefObject<number>;
  previewAnchorId: MutableRefObject<number>;
  setReadingDefault: Dispatch<
    SetStateAction<{ owner: string; value: string | null | undefined } | undefined>
  >;
  setCurrentRevision: Dispatch<SetStateAction<string | undefined>>;
  setCommitTarget: Dispatch<
    SetStateAction<{ commit: GitCommitSummary; path?: string } | undefined>
  >;
  setMode: Dispatch<SetStateAction<ReviewMode>>;
  setMarkdownPreview: Dispatch<SetStateAction<boolean>>;
  setSourceTarget: Dispatch<SetStateAction<Extract<ReviewTarget, { kind: "source" }> | undefined>>;
  setDiffTarget: Dispatch<SetStateAction<Extract<ReviewTarget, { kind: "diff" }> | undefined>>;
  setTabs: Dispatch<SetStateAction<ReviewTab[]>>;
  setTabCloseRequest: Dispatch<SetStateAction<ReviewTabCloseRequest | undefined>>;
  setNavigationHistory: Dispatch<SetStateAction<CodeNavigationEntry[]>>;
  setNavigationForwardHistory: Dispatch<SetStateAction<CodeNavigationEntry[]>>;
  setSymbolRestore: Dispatch<SetStateAction<SymbolRestoreRequest | undefined>>;
  setCloseSymbolRequest: Dispatch<SetStateAction<number>>;
  setPreviewAnchor: Dispatch<
    SetStateAction<{ path: string; hash: string; id: number } | undefined>
  >;
  setCloseRequest: Dispatch<SetStateAction<number>>;
  mutateMobileReview: typeof mutateReviewState;
}

function createNavigateCodeHandler(
  ports: ReviewNavigationStatePorts,
  openSource: (
    path: string,
    revealLine?: number,
    preserveNavigation?: boolean,
    revealRange?: Omit<CodeRevealRange, "id">,
  ) => void,
) {
  return (
    location: { path: string; start: CodeRevealRange["start"]; end: CodeRevealRange["end"] },
    origin: SymbolPoint,
  ): void => {
    if (ports.target.kind !== "source") return;
    const previous: CodeNavigationEntry = {
      kind: "source",
      path: ports.target.path,
      revealLine: ports.currentVisibleLine.current ?? origin.row + 1,
      symbol: origin,
    };
    ports.setNavigationHistory((history) => [...history, previous].slice(-32));
    ports.setNavigationForwardHistory([]);
    ports.setSymbolRestore(undefined);
    ports.setCloseSymbolRequest((value) => value + 1);
    ports.currentSymbol.current = undefined;
    ports.currentNavigationFrame.current = {
      kind: "source",
      path: location.path,
      revealLine: location.start.row + 1,
      navigationRange: { start: location.start, end: location.end },
    };
    openSource(location.path, location.start.row + 1, true, {
      start: location.start,
      end: location.end,
    });
  };
}

function buildGitTabs(
  gitQueue: readonly GitReviewEntry[],
  tabs: readonly ReviewTab[],
): ReviewTab[] {
  return gitQueue
    .map((entry): ReviewTab => {
      const key = reviewTabKey({
        kind: "diff",
        path: entry.change.path,
        scope: entry.scope,
        ...(entry.comparison ? { comparison: entry.comparison } : {}),
        pinned: false,
      });
      return {
        kind: "diff",
        path: entry.change.path,
        scope: entry.scope,
        ...(entry.comparison ? { comparison: entry.comparison } : {}),
        pinned: tabs.find((tab) => reviewTabKey(tab) === key)?.pinned ?? false,
      };
    })
    .sort((left, right) => Number(right.pinned) - Number(left.pinned));
}

function useRetainChangedDiffTabs(
  gitQueue: readonly GitReviewEntry[],
  setTabs: Dispatch<SetStateAction<ReviewTab[]>>,
): void {
  useEffect(() => {
    const changedKeys = new Set(
      gitQueue.map((entry) =>
        reviewTabKey({
          kind: "diff",
          path: entry.change.path,
          scope: entry.scope,
          ...(entry.comparison ? { comparison: entry.comparison } : {}),
          pinned: false,
        }),
      ),
    );
    setTabs((current) => retainChangedDiffTabs(current, changedKeys));
  }, [gitQueue, setTabs]);
}

function useClearResolvedDiffTarget(
  target: ReviewTarget,
  gitQueue: readonly GitReviewEntry[],
  setDiffTarget: Dispatch<SetStateAction<Extract<ReviewTarget, { kind: "diff" }> | undefined>>,
  setCurrentRevision: Dispatch<SetStateAction<string | undefined>>,
): void {
  useEffect(() => {
    if (target.kind !== "diff") return;
    const stillChanged = gitQueue.some(
      (entry) =>
        entry.change.path === target.path &&
        entry.scope === target.scope &&
        entry.comparison === target.comparison,
    );
    if (!stillChanged) {
      setDiffTarget(undefined);
      setCurrentRevision(undefined);
    }
  }, [gitQueue, setCurrentRevision, setDiffTarget, target]);
}

function useMarkdownLinkFollower(
  ports: ReviewNavigationStatePorts,
  currentNavigationEntry: () => CodeNavigationEntry | undefined,
  openSource: (path: string, revealLine?: number, preserveNavigation?: boolean) => void,
): (href: string) => boolean {
  const {
    target,
    currentSymbol,
    currentNavigationFrame,
    previewAnchorId,
    setNavigationHistory,
    setNavigationForwardHistory,
    setSymbolRestore,
    setCloseSymbolRequest,
    setPreviewAnchor,
  } = ports;
  const followMarkdownLinkNow = (href: string): boolean => {
    if (target.kind !== "source") return false;
    const resolved = resolveReviewLink(target.path, href);
    if (resolved.kind === "external") return false;
    if (resolved.kind === "unsupported") {
      notify("That link points outside this workspace.", "warning");
      return true;
    }
    if (resolved.kind === "anchor") {
      navigationHaptic();
      setPreviewAnchor({
        path: target.path,
        hash: resolved.hash,
        id: ++previewAnchorId.current,
      });
      return true;
    }
    if (resolved.path === target.path) {
      if (resolved.hash) {
        setPreviewAnchor({
          path: target.path,
          hash: resolved.hash,
          id: ++previewAnchorId.current,
        });
      }
      return true;
    }
    navigationHaptic();
    const previous = currentNavigationEntry();
    if (previous) {
      setNavigationHistory((history) => [...history, previous].slice(-32));
    }
    setNavigationForwardHistory([]);
    setSymbolRestore(undefined);
    setCloseSymbolRequest((value) => value + 1);
    currentSymbol.current = undefined;
    currentNavigationFrame.current = {
      kind: "source",
      path: resolved.path,
      ...(resolved.line === undefined ? {} : { revealLine: resolved.line }),
    };
    setPreviewAnchor(
      resolved.hash === undefined
        ? undefined
        : { path: resolved.path, hash: resolved.hash, id: ++previewAnchorId.current },
    );
    openSource(resolved.path, resolved.line, true);
    return true;
  };

  // The rendered preview must keep one identity across Review renders.
  const followMarkdownLinkRef = useRef(followMarkdownLinkNow);
  followMarkdownLinkRef.current = followMarkdownLinkNow;
  const followMarkdownLink = useCallback(
    (href: string): boolean => followMarkdownLinkRef.current(href),
    [],
  );

  return followMarkdownLink;
}

function useReviewSourceNavigation(ports: ReviewNavigationStatePorts) {
  const {
    target,
    workspace,
    currentSession,
    explicitProjectContext,
    directoryValue,
    navigationHistory,
    navigationForwardHistory,
    currentSymbol,
    currentVisibleLine,
    currentNavigationFrame,
    symbolRestoreId,
    revealRangeId,
    setReadingDefault,
    setCurrentRevision,
    setCommitTarget,
    setMode,
    setMarkdownPreview,
    setSourceTarget,
    setTabs,
    setNavigationHistory,
    setNavigationForwardHistory,
    setSymbolRestore,
    setCloseSymbolRequest,
    setCloseRequest,
    mutateMobileReview,
  } = ports;

  const openSource = (
    path: string,
    revealLine?: number,
    preserveNavigation = false,
    revealRange?: Omit<CodeRevealRange, "id">,
  ): void => {
    if (currentSession && !explicitProjectContext)
      setReadingDefault({ owner: currentSession.id, value: directoryValue });
    const revealRequestId =
      revealLine !== undefined || revealRange ? ++revealRangeId.current : undefined;
    currentVisibleLine.current = revealLine;
    if (!preserveNavigation) {
      currentNavigationFrame.current = {
        kind: "source",
        path,
        ...(revealLine === undefined ? {} : { revealLine }),
      };
    }
    setCurrentRevision(undefined);
    setCommitTarget(undefined);
    setMode("files");
    if (workspace?.sessionId) {
      mutateMobileReview(workspace.sessionId, "open", { path });
    }
    setMarkdownPreview(isMarkdownReviewPath(path));
    setSourceTarget({
      kind: "source",
      path,
      ...(revealLine === undefined ? {} : { revealLine }),
      ...(revealRequestId === undefined ? {} : { revealRequestId }),
      ...(revealRange ? { revealRange: { ...revealRange, id: revealRequestId! } } : {}),
    });
    setTabs((current) => openReviewTab(current, { kind: "source", path, pinned: false }));
    if (!preserveNavigation) {
      setNavigationHistory([]);
      setNavigationForwardHistory([]);
      setSymbolRestore(undefined);
      currentSymbol.current = undefined;
    }
    setCloseRequest((value) => value + 1);
  };

  const restoreNavigationEntry = (entry: CodeNavigationEntry): void => {
    currentNavigationFrame.current = entry;
    currentSymbol.current = undefined;
    currentVisibleLine.current = entry.revealLine;
    setCloseSymbolRequest((value) => value + 1);
    if (entry.symbol) {
      setSymbolRestore({
        path: entry.path,
        ...entry.symbol,
        id: ++symbolRestoreId.current,
      });
    } else {
      setSymbolRestore(undefined);
    }
    const row = Math.max(0, (entry.revealLine ?? 1) - 1);
    openSource(
      entry.path,
      entry.revealLine,
      true,
      entry.navigationRange ?? {
        start: entry.symbol ?? { row, column: 0 },
        end: entry.symbol
          ? { row: entry.symbol.row, column: entry.symbol.column + 1 }
          : { row, column: Number.MAX_SAFE_INTEGER },
      },
    );
  };

  const currentNavigationEntry = (): CodeNavigationEntry | undefined => {
    if (target.kind !== "source") return undefined;
    const frame = currentNavigationFrame.current;
    if (frame?.path === target.path) return frame;
    return {
      kind: "source",
      path: target.path,
      ...(currentVisibleLine.current === undefined
        ? {}
        : { revealLine: currentVisibleLine.current }),
    };
  };

  const followMarkdownLink = useMarkdownLinkFollower(ports, currentNavigationEntry, openSource);

  const navigateBack = (): void => {
    const previous = navigationHistory.at(-1);
    if (!previous) return;
    navigationHaptic();
    const current = currentNavigationEntry();
    if (current) setNavigationForwardHistory((history) => [...history, current].slice(-32));
    setNavigationHistory((history) => history.slice(0, -1));
    restoreNavigationEntry(previous);
  };

  const navigateForward = (): void => {
    const next = navigationForwardHistory.at(-1);
    if (!next) return;
    navigationHaptic();
    const current = currentNavigationEntry();
    if (current) setNavigationHistory((history) => [...history, current].slice(-32));
    setNavigationForwardHistory((history) => history.slice(0, -1));
    restoreNavigationEntry(next);
  };

  const handleNavigateCode = createNavigateCodeHandler(ports, openSource);

  return {
    openSource,
    followMarkdownLink,
    navigateBack,
    navigateForward,
    handleNavigateCode,
  };
}

function useReviewTabMutations({
  ports,
  activeTabKey,
  gitTabs,
  modeTabs,
  activateTab,
}: {
  ports: ReviewNavigationStatePorts;
  activeTabKey: string | undefined;
  gitTabs: ReviewTab[];
  modeTabs: ReviewTab[];
  activateTab: (tab: ReviewTab) => void;
}) {
  const {
    mode,
    workspace,
    tabs,
    tabCloseRequest,
    currentSymbol,
    setSourceTarget,
    setDiffTarget,
    setTabs,
    setTabCloseRequest,
    setNavigationHistory,
    setNavigationForwardHistory,
    setSymbolRestore,
    mutateMobileReview,
  } = ports;
  const closeTab = (key: string): void => {
    const closing = tabs.find((tab) => reviewTabKey(tab) === key);
    const fallback = adjacentReviewTabAfterClose(tabs, key);
    if (closing?.kind === "source" && workspace?.sessionId) {
      mutateMobileReview(workspace.sessionId, "close", { path: closing.path });
    }
    setTabs(closeReviewTab(tabs, key));
    if (activeTabKey !== key) return;
    if (fallback) activateTab(fallback);
    else if (mode === "files") setSourceTarget(undefined);
    else setDiffTarget(undefined);
  };

  const closeOtherTabs = (key: string): void => {
    if (workspace?.sessionId) {
      for (const tab of modeTabs) {
        if (tab.kind === "source" && reviewTabKey(tab) !== key && !tab.pinned) {
          mutateMobileReview(workspace.sessionId, "close", { path: tab.path });
        }
      }
    }
    const keep = modeTabs.find((tab) => reviewTabKey(tab) === key);
    setTabs((current) => [
      ...current.filter((tab) => tab.kind !== "source"),
      ...closeOtherReviewTabs(
        current.filter((tab) => tab.kind === "source"),
        key,
      ),
    ]);
    if (keep) activateTab(keep);
  };

  const closeAllTabs = (): void => {
    if (workspace?.sessionId) {
      for (const tab of modeTabs) {
        if (tab.kind === "source") {
          mutateMobileReview(workspace.sessionId, "close", { path: tab.path });
        }
      }
    }
    setTabs((current) => closeAllReviewTabs(current, "source"));
    setSourceTarget(undefined);
    setNavigationHistory([]);
    setNavigationForwardHistory([]);
    setSymbolRestore(undefined);
    currentSymbol.current = undefined;
  };

  const requestCloseTab = (key: string, anchor: HTMLElement): void => {
    navigationHaptic();
    setTabCloseRequest({ kind: "one", key, anchor });
  };

  const confirmTabCloseRequest = (): void => {
    const request = tabCloseRequest;
    if (!request) return;
    setTabCloseRequest(undefined);
    importantHaptic();
    if (request.kind === "one") closeTab(request.key);
    else if (request.kind === "others") closeOtherTabs(request.key);
    else closeAllTabs();
  };

  const togglePinTab = (key: string): void => {
    const source = tabs.find((tab) => tab.kind === "source" && reviewTabKey(tab) === key);
    if (source?.kind === "source" && workspace?.sessionId) {
      mutateMobileReview(workspace.sessionId, "setPinned", {
        path: source.path,
        pinned: !source.pinned,
      });
    }
    setTabs((current) => {
      if (current.some((tab) => reviewTabKey(tab) === key)) {
        return toggleReviewTabPin(current, key);
      }
      const gitTab = gitTabs.find((tab) => reviewTabKey(tab) === key);
      return gitTab ? [...current, { ...gitTab, pinned: true }] : current;
    });
  };

  const reorderTabs = (movingKey: string, targetKey: string): void => {
    const next = reorderReviewTabs(tabs, movingKey, targetKey);
    setTabs(next);
    if (workspace?.sessionId) {
      mutateMobileReview(workspace.sessionId, "reorder", {
        paths: next.flatMap((tab) => (tab.kind === "source" ? [tab.path] : [])),
      });
    }
  };

  return {
    requestCloseTab,
    confirmTabCloseRequest,
    togglePinTab,
    reorderTabs,
  };
}

export function useReviewCodeNavigation(ports: ReviewNavigationStatePorts) {
  const sourceNav = useReviewSourceNavigation(ports);
  const {
    mode,
    target,
    commitTarget,
    workspace,
    currentSession,
    explicitProjectContext,
    directoryValue,
    tabs,
    gitQueue,
    setReadingDefault,
    setCurrentRevision,
    setCommitTarget,
    setMode,
    setSourceTarget,
    setDiffTarget,
    setTabs,
    setCloseRequest,
    mutateMobileReview,
  } = ports;

  const openDiff = (entry: GitReviewEntry, queue: GitReviewEntry[]): void => {
    if (currentSession && !explicitProjectContext)
      setReadingDefault({ owner: currentSession.id, value: directoryValue });
    setCurrentRevision(undefined);
    setCommitTarget(undefined);
    setMode("git");
    if (workspace?.sessionId) {
      mutateMobileReview(workspace.sessionId, "setMode", { mode: "git" });
    }
    setDiffTarget({
      kind: "diff",
      path: entry.change.path,
      scope: entry.scope,
      ...(entry.comparison ? { comparison: entry.comparison } : {}),
      queue,
    });
    setCloseRequest((value) => value + 1);
  };

  const openCommit = (commit: GitCommitSummary): void => {
    if (currentSession && !explicitProjectContext)
      setReadingDefault({ owner: currentSession.id, value: directoryValue });
    navigationHaptic();
    setMode("git");
    setDiffTarget(undefined);
    setCurrentRevision(undefined);
    setCommitTarget({ commit });
    if (workspace?.sessionId) {
      mutateMobileReview(workspace.sessionId, "setMode", { mode: "git" });
    }
  };

  const activateTab = (tab: ReviewTab): void => {
    if (tab.kind === "source") {
      sourceNav.openSource(tab.path);
      return;
    }
    if (tab.kind === "commit") {
      setCommitTarget((current) =>
        current ? { commit: current.commit, path: tab.path } : current,
      );
      return;
    }
    const entry = gitQueue.find(
      (candidate) =>
        candidate.change.path === tab.path &&
        candidate.scope === tab.scope &&
        candidate.comparison === tab.comparison,
    );
    if (entry) openDiff(entry, gitQueue);
  };

  const activeTabKey = commitTarget?.path
    ? reviewTabKey({ kind: "commit", path: commitTarget.path, pinned: false })
    : target.kind === "source"
      ? reviewTabKey({ ...target, pinned: false })
      : target.kind === "diff"
        ? reviewTabKey({ ...target, pinned: false })
        : undefined;

  const gitTabs = buildGitTabs(gitQueue, tabs);

  const modeTabs = mode === "files" ? tabs.filter((tab) => tab.kind === "source") : gitTabs;

  const activateOrCollapseTab = (tab: ReviewTab): void => {
    if (reviewTabKey(tab) === activeTabKey) {
      navigationHaptic();
      if (tab.kind === "source") setSourceTarget(undefined);
      else if (tab.kind === "commit") {
        setCommitTarget((current) => (current ? { commit: current.commit } : current));
      } else setDiffTarget(undefined);
      return;
    }
    activateTab(tab);
  };

  useRetainChangedDiffTabs(gitQueue, setTabs);

  const tabMutations = useReviewTabMutations({
    ports,
    activeTabKey,
    gitTabs,
    modeTabs,
    activateTab,
  });

  const reviewIndex =
    target.kind === "diff"
      ? target.queue.findIndex(
          (entry) =>
            entry.change.path === target.path &&
            entry.scope === target.scope &&
            entry.comparison === target.comparison,
        )
      : -1;

  useClearResolvedDiffTarget(target, gitQueue, setDiffTarget, setCurrentRevision);

  const moveReview = (offset: number): void => {
    if (target.kind !== "diff") return;
    const entry = target.queue[reviewIndex + offset];
    if (entry) openDiff(entry, target.queue);
  };

  return {
    ...sourceNav,
    openDiff,
    openCommit,
    activeTabKey,
    gitTabs,
    modeTabs,
    activateOrCollapseTab,
    ...tabMutations,
    reviewIndex,
    moveReview,
  };
}
