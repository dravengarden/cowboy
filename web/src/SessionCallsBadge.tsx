/** Pure presentation of the running managed-calls pill. */
import { SessionCallsBadgeView } from "./SessionCallsBadgeView";
import { useRunningChildCallsCount } from "./useSessionMetaStore";
export { SessionCallsBadgeView } from "./SessionCallsBadgeView";
export { runningCallsByParent } from "./useSessionMetaStore";

export function SessionCallsBadge({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const running = useRunningChildCallsCount(sessionId);
  return <SessionCallsBadgeView running={running} />;
}
