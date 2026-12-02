import { useStoreSelector } from "../store";

export function useBranchRelationCount(sessionId: string): number {
  return useStoreSelector((state) => {
    const self = state.sessions.find((entry) => entry.id === sessionId);
    if (!self || self.system) return 0;
    let count = self.forked_from || self.continued_from ? 1 : 0;
    for (const entry of state.sessions) {
      if (entry.forked_from === sessionId || entry.continued_from === sessionId) count += 1;
    }
    return count;
  });
}

export function useLineageBranchSessions(sessionId: string) {
  const session = useStoreSelector((state) =>
    state.sessions.find((entry) => entry.id === sessionId),
  );
  const sessions = useStoreSelector((state) => state.sessions);
  return { session, sessions };
}
