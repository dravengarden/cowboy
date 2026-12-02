import { draftRepository } from "./documents/store";
import type { MachineSummary, SessionMeta } from "./protocol";
import type { SessionFoldersValue } from "./sessionFolders";
import {
  moveDraft,
  mutateMobileReview,
  openSession,
  restoreItems,
  setSessionFolderDefault,
  trashFolderKeeping,
  useMobileReviewState,
  useStoreSelector,
} from "./store";

export {
  draftRepository,
  moveDraft,
  mutateMobileReview,
  openSession,
  restoreItems,
  setSessionFolderDefault,
  trashFolderKeeping,
  useMobileReviewState,
};

export function useSessionFoldersTree(): SessionFoldersValue {
  return useStoreSelector((snapshot) => snapshot.sessionFolders);
}

export function useSessionsList(): readonly SessionMeta[] {
  return useStoreSelector((state) => state.sessions);
}

export function useDraftDestinationSlice(): {
  sessions: readonly SessionMeta[];
  folders: SessionFoldersValue;
  order: readonly string[];
} {
  const sessions = useStoreSelector((snapshot) => snapshot.sessions);
  const folders = useStoreSelector((snapshot) => snapshot.sessionFolders);
  const order = useStoreSelector((snapshot) => snapshot.workspaceOrder);
  return { sessions, folders, order };
}

export function useFolderDefaultsSlice(): {
  tree: SessionFoldersValue;
  machines: readonly MachineSummary[];
} {
  const tree = useStoreSelector((state) => state.sessionFolders);
  const machines = useStoreSelector((state) => state.machines);
  return { tree, machines };
}

export function useReviewDirectorySlice(): {
  sessions: readonly SessionMeta[];
  machines: readonly MachineSummary[];
  tree: SessionFoldersValue;
} {
  const sessions = useStoreSelector((s) => s.sessions);
  const machines = useStoreSelector((s) => s.machines);
  const tree = useStoreSelector((s) => s.sessionFolders);
  return { sessions, machines, tree };
}

export function usePaginationCoveredFrom(sessionId: string): number | null {
  return useStoreSelector((snapshot) => {
    const pagination = snapshot.pagination.get(sessionId);
    return pagination && !pagination.reachedStart ? pagination.beforeSeq : null;
  });
}

export function useLiveOrTrashedSession(linkId: string): {
  session: SessionMeta | undefined;
  trashed: SessionMeta | undefined;
} {
  const session = useStoreSelector((state) => state.sessions.find((entry) => entry.id === linkId));
  const trashed = useStoreSelector((state) =>
    state.trashedSessions.find((entry) => entry.id === linkId),
  );
  return { session, trashed };
}

export function useUndoHistoryStoreSlice(): {
  ready: boolean;
  live: readonly SessionMeta[];
  trashed: readonly SessionMeta[];
  folders: SessionFoldersValue;
} {
  const ready = useStoreSelector((state) => state.sessionsLoaded && state.sessionFoldersReady);
  const live = useStoreSelector((state) => state.sessions);
  const trashed = useStoreSelector((state) => state.trashedSessions);
  const folders = useStoreSelector((state) => state.trashFolders);
  return { ready, live, trashed, folders };
}
