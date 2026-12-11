import { apiFetchStatus } from "../../api/httpClient";
import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useEffect,
  useMemo,
} from "react";
import { setActiveSessionId } from "../../controlPlane";
import type { PullSummary } from "../../extensions/api";
import { navigationHaptic } from "../../haptic";
import type { SessionMeta } from "../../protocol";
import type { Choice } from "../../review/remoteReviewSources";
import {
  buildReviewContextProjects,
  orderReviewContextProjects,
  popReviewSessionHistory,
  previousReviewSessionId,
  pushReviewSessionHistory,
  type ReviewContextProject,
  reviewLinkedSessions,
  reviewRegisteredWorkspaces,
  workspaceCodeContextId,
} from "../../review/reviewContextModel";
import { resolveReviewDirectory } from "../../reviewDirectoryDefault";
import { useAnnouncedSessionContext } from "../../SessionContextCue";
import { sessionProjectDirectory } from "../../sessionProject";
import { type mutateMobileReview as mutateReviewState, openSession } from "../../store";
import type { ReviewTarget } from "./DocumentView";
import { bindPullRequest } from "./RemoteReviewApp";
import { forgetRepositoryPulls } from "./repositoryPulls";
import type { ReviewMode } from "./reviewMode";
import type { ReviewRepositoryContext } from "./useReviewBufferAndManifest";

export interface ReviewProjectCodeContext {
  ownerSessionId: string | null;
  sessionId: string;
  cwd: string;
  provider: string;
  title: string;
  machineId: string;
  workspaceId?: string;
  project: string;
  kind?: string;
}

export interface ReviewContextActionsPorts {
  activeSessionId: string | null | undefined;
  boundSessionId: string | null | undefined;
  sessions: readonly SessionMeta[];
  currentSession: SessionMeta | undefined;
  machineInventories: Parameters<typeof resolveReviewDirectory>[3];
  executionMachineId: string | undefined;
  executionState: string | undefined;
  sessionMachineId: string | undefined;
  sessionRegisteredWorkspaceId: string | undefined;
  sessionLocation: { project: string; kind: string } | undefined;
  sessionBindings: readonly string[] | undefined;
  directoryDefaultValue: string | null | undefined;
  explicitProjectContext: ReviewProjectCodeContext | undefined;
  projectCodeContext: ReviewProjectCodeContext | undefined;
  workspace: { sessionId: string; cwd?: string } | null | undefined;
  repositoryContext: ReviewRepositoryContext | undefined;
  gitComparison: string | null | undefined;
  gitQueueLength: number;
  changeCount: number;
  mode: ReviewMode;
  sessionSwitcherOpen: boolean;
  contextTab: "sessions" | "projects";
  contextProjectKey: string | undefined;
  sessionHistory: string[];
  sessionListRef: RefObject<HTMLDivElement | null>;
  projectContextSessionRef: MutableRefObject<string | null | undefined>;
  observedSessionRef: MutableRefObject<string | undefined>;
  pullBindRef: MutableRefObject<AbortController | undefined>;
  suppressedHistoryTargetRef: MutableRefObject<string | undefined>;
  setProjectCodeContext: Dispatch<SetStateAction<ReviewProjectCodeContext | undefined>>;
  setReadingDefault: Dispatch<
    SetStateAction<{ owner: string; value: string | null | undefined } | undefined>
  >;
  setSessionHistory: Dispatch<SetStateAction<string[]>>;
  setContextError: Dispatch<SetStateAction<string | undefined>>;
  setMode: Dispatch<SetStateAction<ReviewMode>>;
  setSourceTarget: Dispatch<SetStateAction<Extract<ReviewTarget, { kind: "source" }> | undefined>>;
  setCommitTarget: Dispatch<SetStateAction<{ commit: any; path?: string } | undefined>>;
  setSessionSwitcherOpen: Dispatch<SetStateAction<boolean>>;
  setContextTab: Dispatch<SetStateAction<"sessions" | "projects">>;
  setContextProjectKey: Dispatch<SetStateAction<string | undefined>>;
  setCloseRequest: Dispatch<SetStateAction<number>>;
  mutateMobileReview: typeof mutateReviewState;
}

function useReviewContextDerived(ports: ReviewContextActionsPorts) {
  const {
    activeSessionId,
    sessions,
    currentSession,
    machineInventories,
    executionMachineId,
    executionState,
    sessionMachineId,
    sessionRegisteredWorkspaceId,
    sessionLocation,
    sessionBindings,
    explicitProjectContext,
    projectCodeContext,
    workspace,
    repositoryContext,
    gitComparison,
    gitQueueLength,
    changeCount,
    contextProjectKey,
    sessionHistory,
  } = ports;

  const currentProject =
    projectCodeContext?.project ?? sessionLocation?.project ?? repositoryContext?.project;
  const contextLabel = projectCodeContext
    ? (projectCodeContext.kind ?? "Project code")
    : (sessionLocation?.kind ?? "Worktree");
  const currentMachineId =
    projectCodeContext?.machineId ??
    executionMachineId ??
    sessionMachineId ??
    (executionState === "unavailable" ? "unavailable" : "local");
  const displayedChangeCount = gitComparison ? gitQueueLength : changeCount;
  const currentMachineInventory = machineInventories.find((m) => m.id === currentMachineId);
  const currentRegisteredWorkspace = projectCodeContext
    ? currentMachineInventory?.workspaces.find((w) => w.id === projectCodeContext.workspaceId)
    : currentMachineInventory?.workspaces.find((w) => w.id === sessionRegisteredWorkspaceId);
  const localMachineId = machineInventories.find((m) => m.local)?.id;
  const currentProjectPath =
    projectCodeContext?.cwd ??
    sessionProjectDirectory(currentSession, currentRegisteredWorkspace?.canonical_path) ??
    undefined;
  const reviewRootPath = workspace?.cwd || (projectCodeContext ? currentProjectPath : undefined);

  const contextProjects = useMemo(
    () =>
      orderReviewContextProjects(
        buildReviewContextProjects(
          sessions,
          currentMachineId,
          reviewRegisteredWorkspaces(currentMachineInventory?.workspaces),
          localMachineId,
          {
            hiddenIds: currentMachineInventory?.picker_hidden_workspaces,
            currentWorkspaceId: currentRegisteredWorkspace?.id,
            selectedProjectKey: contextProjectKey,
          },
        ),
        currentProject,
        currentMachineId,
      ),
    [
      currentMachineId,
      currentMachineInventory?.workspaces,
      currentMachineInventory?.picker_hidden_workspaces,
      currentRegisteredWorkspace?.id,
      contextProjectKey,
      currentProject,
      sessions,
      localMachineId,
    ],
  );
  const selectedContextProject = contextProjects.find((p) => p.key === contextProjectKey);
  const currentContextProject = contextProjects.find((project) =>
    projectCodeContext
      ? project.registeredWorkspace?.id === projectCodeContext.workspaceId
      : project.sessions.some((session) => session.id === currentSession?.id),
  );
  const sessionById = new Map(sessions.map((session) => [session.id, session]));
  const previousSessionId = previousReviewSessionId(
    sessionHistory,
    activeSessionId ?? undefined,
    new Set(sessionById.keys()),
  );
  const previousSession = previousSessionId ? sessionById.get(previousSessionId) : undefined;
  const linkedContext = useAnnouncedSessionContext(
    currentSession?.id ?? "",
    !!(currentSession?.continued_from || currentSession?.forked_from),
  );
  const boundContexts = useMemo(
    () =>
      currentSession
        ? (sessionBindings ?? []).map((value) => ({
            value,
            ...resolveReviewDirectory(value, currentSession, sessions, machineInventories),
          }))
        : [],
    [currentSession, machineInventories, sessionBindings, sessions],
  );
  const linkedSessions = useMemo(
    () =>
      reviewLinkedSessions(currentSession, linkedContext, sessions).filter(
        (session) => !sessionBindings?.includes(`session::${session.id}`),
      ),
    [currentSession, linkedContext, sessionBindings, sessions],
  );
  // Worktrees list comes from the repository on screen; its registered project
  // is what a worktree of it is read under.
  const sessionProject = currentSession
    ? resolveReviewDirectory("project", currentSession, sessions, machineInventories).context
    : undefined;
  const worktreeProjectSource = projectCodeContext?.workspaceId
    ? projectCodeContext
    : sessionProject;
  const openableWorktreeProject =
    worktreeProjectSource?.workspaceId &&
    machineInventories.find((m) => m.id === worktreeProjectSource.machineId)?.local
      ? {
          machineId: worktreeProjectSource.machineId,
          workspaceId: worktreeProjectSource.workspaceId,
        }
      : undefined;
  const viewedContext = projectCodeContext?.sessionId.startsWith("worktree::")
    ? projectCodeContext.sessionId
    : projectCodeContext
      ? projectCodeContext.workspaceId && projectCodeContext.kind !== "Worktree"
        ? `workspace::${projectCodeContext.machineId}::${projectCodeContext.workspaceId}`
        : `session::${projectCodeContext.sessionId}`
      : undefined;
  const contextReturnSession = explicitProjectContext ? currentSession : previousSession;

  return {
    currentProject,
    contextLabel,
    currentMachineId,
    displayedChangeCount,
    currentMachineInventory,
    reviewRootPath,
    contextProjects,
    selectedContextProject,
    currentContextProject,
    previousSession,
    boundContexts,
    linkedSessions,
    openableWorktreeProject,
    viewedContext,
    contextReturnSession,
  };
}

function useReviewContextEffects(ports: ReviewContextActionsPorts, currentMachineId: string): void {
  const {
    activeSessionId,
    sessions,
    sessionSwitcherOpen,
    contextTab,
    contextProjectKey,
    sessionListRef,
    projectContextSessionRef,
    observedSessionRef,
    suppressedHistoryTargetRef,
    setProjectCodeContext,
    setReadingDefault,
    setSessionHistory,
  } = ports;
  useEffect(() => {
    const next = activeSessionId;
    const previous = observedSessionRef.current;
    if (!next || next === previous) return;
    if (previous && suppressedHistoryTargetRef.current !== next) {
      setSessionHistory((history) => [...pushReviewSessionHistory(history, previous, next)]);
    }
    if (suppressedHistoryTargetRef.current === next) {
      suppressedHistoryTargetRef.current = undefined;
    }
    observedSessionRef.current = next;
  }, [activeSessionId, observedSessionRef, setSessionHistory, suppressedHistoryTargetRef]);

  useEffect(() => {
    if (projectContextSessionRef.current !== activeSessionId) {
      projectContextSessionRef.current = activeSessionId;
      setProjectCodeContext(undefined);
      setReadingDefault(undefined);
    }
  }, [activeSessionId, projectContextSessionRef, setProjectCodeContext, setReadingDefault]);

  useEffect(() => {
    const valid = new Set(sessions.map((session) => session.id));
    setSessionHistory((history) => history.filter((id) => valid.has(id)));
  }, [sessions, setSessionHistory]);

  useEffect(() => {
    if (!sessionSwitcherOpen || contextTab !== "projects") return undefined;
    if (currentMachineId === "local") return undefined;
    void apiFetchStatus(`/api/machines/${encodeURIComponent(currentMachineId)}/refresh`, {
      method: "POST",
    }).catch(() => undefined);
    return undefined;
  }, [contextTab, currentMachineId, sessionSwitcherOpen]);

  useEffect(() => {
    if (!sessionSwitcherOpen) return undefined;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const list = sessionListRef.current;
        if (list) list.scrollTop = 0;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [contextProjectKey, contextTab, sessionListRef, sessionSwitcherOpen]);
}

function createOpenRepositoryPull(
  ports: ReviewContextActionsPorts,
): (choice: Choice, pull: PullSummary) => void {
  return (choice: Choice, pull: PullSummary): void => {
    const sessionId = ports.workspace?.sessionId;
    if (!sessionId) return;
    navigationHaptic();
    ports.pullBindRef.current?.abort();
    const controller = new AbortController();
    ports.pullBindRef.current = controller;
    void bindPullRequest(sessionId, choice, pull.number, controller.signal)
      .then((binding) => {
        if (controller.signal.aborted) return;
        ports.mutateMobileReview(sessionId, "setRemoteReview", { binding });
        ports.mutateMobileReview(sessionId, "selectRemoteReview", { selected: true });
        ports.setCloseRequest((value) => value + 1);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        forgetRepositoryPulls(sessionId);
        ports.mutateMobileReview(sessionId, "selectRemoteReview", { selected: true });
        ports.setCloseRequest((value) => value + 1);
      });
  };
}

export function useReviewContextActions(ports: ReviewContextActionsPorts) {
  const derived = useReviewContextDerived(ports);
  const {
    activeSessionId,
    boundSessionId,
    sessions,
    currentSession,
    machineInventories,
    directoryDefaultValue,
    projectCodeContext,
    workspace,
    mode,
    suppressedHistoryTargetRef,
    setProjectCodeContext,
    setReadingDefault,
    setSessionHistory,
    setContextError,
    setMode,
    setSourceTarget,
    setCommitTarget,
    setSessionSwitcherOpen,
    setContextTab,
    setContextProjectKey,
    mutateMobileReview,
  } = ports;

  useReviewContextEffects(ports, derived.currentMachineId);

  const switchSession = (session: SessionMeta, rememberCurrent = true): void => {
    navigationHaptic();
    const currentId = activeSessionId;
    if (rememberCurrent && currentId && currentId !== session.id) {
      setSessionHistory((history) => [...pushReviewSessionHistory(history, currentId, session.id)]);
    }
    suppressedHistoryTargetRef.current = session.id;
    setProjectCodeContext(undefined);
    setReadingDefault(undefined);
    setActiveSessionId(session.id);
    openSession(session.id);
    setSessionSwitcherOpen(false);
  };

  const openProjectTarget = (project: ReviewContextProject): void => {
    const registered = project.registeredWorkspace;
    if (!registered) return;
    navigationHaptic();
    setContextError(undefined);
    const sessionId = workspaceCodeContextId(project.machineId, registered.id);
    mutateMobileReview(sessionId, "setMode", { mode: "files" });
    setProjectCodeContext({
      ownerSessionId: boundSessionId ?? null,
      sessionId,
      cwd: registered.canonicalPath,
      provider: "read-only",
      title: `Project code · ${project.label}`,
      machineId: project.machineId,
      workspaceId: registered.id,
      project: project.label,
    });
    setMode("files");
    setSourceTarget(undefined);
    setSessionSwitcherOpen(false);
  };

  const returnToSessionContext = (): void => {
    if (projectCodeContext && currentSession) {
      switchSession(currentSession, false);
      return;
    }
    if (!derived.previousSession) return;
    setSessionHistory((history) => [
      ...popReviewSessionHistory(history, derived.previousSession!.id),
    ]);
    switchSession(derived.previousSession, false);
  };

  const openDefaultDirectory = (): void => {
    if (!currentSession) return;
    const resolved = resolveReviewDirectory(
      directoryDefaultValue,
      currentSession,
      sessions,
      machineInventories,
    );
    if (!resolved.context) {
      setContextError(resolved.error);
      return;
    }
    setReadingDefault({ owner: currentSession.id, value: directoryDefaultValue });
    setProjectCodeContext(undefined);
    setSourceTarget(undefined);
    setSessionSwitcherOpen(false);
  };

  /** Read another code context; the Agent stays on this session. */
  const openBoundContext = (value: string): void => {
    if (!currentSession) return;
    navigationHaptic();
    const resolved = resolveReviewDirectory(value, currentSession, sessions, machineInventories);
    if (!resolved.context) {
      setContextError(resolved.error);
      return;
    }
    setContextError(undefined);
    setProjectCodeContext({ ...resolved.context, ownerSessionId: boundSessionId ?? null });
    setMode("git");
    setSourceTarget(undefined);
    setSessionSwitcherOpen(false);
  };

  const openLinkedSession = (session: SessionMeta): void =>
    openBoundContext(`session::${session.id}`);

  const openRepositoryPull = createOpenRepositoryPull(ports);

  const openContextSwitcher = (): void => {
    navigationHaptic();
    setContextTab("projects");
    setContextProjectKey(derived.currentContextProject?.key);
    setSessionSwitcherOpen(true);
  };

  const activateReviewMode = (nextMode: ReviewMode): void => {
    if (nextMode === mode) return;
    navigationHaptic();
    setMode(nextMode);
    if (nextMode === "files") setCommitTarget(undefined);
    if (workspace?.sessionId) {
      mutateMobileReview(workspace.sessionId, "setMode", { mode: nextMode });
    }
  };

  return {
    ...derived,
    switchSession,
    openProjectTarget,
    returnToSessionContext,
    openDefaultDirectory,
    openBoundContext,
    openLinkedSession,
    openRepositoryPull,
    openContextSwitcher,
    activateReviewMode,
  };
}
