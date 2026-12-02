import { useCallback, useState } from "react";
import { documentNotice } from "./documents/DocumentNotifications";
import type { SessionMeta } from "./protocol";
import { displayedSessionOrder } from "./sessionTree";
import { placeSessions, reorderSessions, trashItems } from "./store";

export function useTriggerSessionsActions({
  sessions,
  settledIds,
  mergeReordered,
  titleForSession,
  onAfterClean,
  onAfterTakeOver,
}: {
  sessions: readonly SessionMeta[];
  settledIds: readonly string[];
  mergeReordered: (all: readonly SessionMeta[], nextIds: readonly string[]) => string[];
  titleForSession: (session: SessionMeta) => string;
  onAfterClean: () => void;
  onAfterTakeOver: () => void;
}) {
  const [cleaning, setCleaning] = useState(false);

  const onReorderTriggers = useCallback(
    (nextIds: string[]): void => {
      const merged = mergeReordered(sessions, nextIds);
      reorderSessions(displayedSessionOrder(merged));
    },
    [mergeReordered, sessions],
  );

  const trashSettled = useCallback(async (): Promise<void> => {
    if (settledIds.length === 0 || cleaning) return;
    setCleaning(true);
    try {
      await trashItems({ sessions: [...settledIds], folders: [] });
      documentNotice(`Moved ${String(settledIds.length)} settled trigger run(s) to Trash.`);
      onAfterClean();
    } catch (error) {
      documentNotice(
        error instanceof Error ? error.message : "Could not move settled runs to Trash.",
      );
    } finally {
      setCleaning(false);
    }
  }, [cleaning, onAfterClean, settledIds]);

  const takeOver = useCallback(
    (session: SessionMeta): void => {
      placeSessions([session.id], null);
      onAfterTakeOver();
      documentNotice(`Promoted “${titleForSession(session)}” to your workspace.`);
    },
    [onAfterTakeOver, titleForSession],
  );

  return { cleaning, onReorderTriggers, trashSettled, takeOver };
}
