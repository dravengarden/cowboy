import { useMemo } from "react";
import { useActiveSessionId } from "../../../controlPlane";
import { useAnnouncedSessionContext } from "../../../SessionContextCue";
import { useReviewMachines, useReviewSessions } from "../useDesktopReviewStore";
import { reviewLinkedSessions } from "../../../review/reviewContextModel";
import { reviewContextOptions } from "../reviewContextOptions";
import type { DesktopReviewContext } from "../useDesktopReviewContext";

export function useReviewContextOptions(context: DesktopReviewContext) {
  const agentId = useActiveSessionId();
  const sessions = useReviewSessions();
  const machines = useReviewMachines();
  const session = sessions.find((item) => item.id === agentId);
  const linkedContext = useAnnouncedSessionContext(
    session?.id ?? "",
    !!(session?.continued_from || session?.forked_from),
  );
  const options = useMemo(() => session
    ? reviewContextOptions(
      session,
      sessions,
      machines,
      reviewLinkedSessions(session, linkedContext, sessions),
      context.agentSynced.bindings ?? [],
    )
    : [], [context.agentSynced.bindings, linkedContext, machines, session, sessions]);
  return { session, options };
}
