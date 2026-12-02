import { managedChildParent } from "./managedCalls";
import type { SessionMeta } from "./protocol";
import { useStoreSelector } from "./store";

const byParentCache = new WeakMap<readonly SessionMeta[], Map<string, number>>();

/**
 * Running managed calls per parent session, read from the child sessions the
 * list already has (no per-row request). One pass per `sessions` snapshot, so
 * a row selects a number and an unchanged row never re-renders.
 */
export function runningCallsByParent(sessions: readonly SessionMeta[]): Map<string, number> {
  const cached = byParentCache.get(sessions);
  if (cached) return cached;
  const counts = new Map<string, number>();
  for (const session of sessions) {
    if (session.status !== "busy" && session.status !== "starting") continue;
    const parent = managedChildParent(session);
    if (parent) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  byParentCache.set(sessions, counts);
  return counts;
}

/** Pure presentation of the running managed-calls pill. */
import { SessionCallsBadgeView } from "./SessionCallsBadgeView";
export { SessionCallsBadgeView } from "./SessionCallsBadgeView";

export function SessionCallsBadge({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const running = useStoreSelector(
    (snapshot) => runningCallsByParent(snapshot.sessions).get(sessionId) ?? 0,
  );
  return <SessionCallsBadgeView running={running} />;
}
