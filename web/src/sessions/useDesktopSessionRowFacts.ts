import { useEffect, useState } from "react";
import { accountIdentity, sessionAccountIdentity } from "../accountIdentity";
import { useCallApproval, useCallApprovalSessionIds } from "../callApproval";
import { contextCue } from "../contextCue";
import { useExploreSessionState } from "../explore/exploreStore";
import type { SessionMeta } from "../protocol";
import { foldedPendingAttention, sessionAttentionLabel } from "../sessionAttentionModel";
import type { SubscriptionSnapshot } from "../subscriptionAccounts";
import { useLiveAwaiting } from "../usePeerWatches";
import { useAnnouncedSessionContext } from "../useSessionContextCueController";
import {
  useRunningChildCallsCount,
  useSessionObligations,
  useSessionTailCached,
  useSyncStatus,
} from "../useSessionMetaStore";
import { fireLabel, fireRel } from "../scheduleTime";

function useScheduleHint(ms: number | undefined): string | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (ms === undefined) return;
    setNow(Date.now());
    const timer = globalThis.setInterval(() => setNow(Date.now()), 30_000);
    return () => globalThis.clearInterval(timer);
  }, [ms]);
  return ms === undefined ? undefined : `${fireLabel(ms, now)} (${fireRel(ms, now)})`;
}

/** Same live attention, delivery, cache and context sources as the Mobile
 * badges. Select only this row's data; nothing here hydrates its transcript. */
export function useDesktopSessionRowFacts({
  session,
  active,
  accounts,
  foldedChildren,
}: {
  session: SessionMeta;
  active: boolean;
  accounts: SubscriptionSnapshot | undefined;
  foldedChildren: readonly SessionMeta[] | undefined;
}) {
  const awaiting = useLiveAwaiting(session.awaiting);
  const call = useCallApproval(session.id);
  const callsJson = useCallApprovalSessionIds();
  const { awaiting: _storedAwaiting, ...withoutAwaiting } = session;
  const effective = awaiting ? { ...withoutAwaiting, awaiting } : withoutAwaiting;
  const inputs = foldedChildren?.length
    ? foldedPendingAttention(
        effective,
        foldedChildren,
        new Set<string>(JSON.parse(callsJson) as string[]),
      )
    : (awaiting?.inputs ?? 0);
  const attention = sessionAttentionLabel(session, call !== null, inputs);
  const context = useAnnouncedSessionContext(session.id);
  const cue = contextCue(
    session.id,
    context,
    (provider, account) => accountIdentity(accounts, provider, account).short,
  );
  const sync = useSyncStatus();
  const cached = useSessionTailCached(session.id);
  return {
    awaiting,
    attention,
    attentionCount:
      (session.attention?.approvals ?? 0) +
      (session.attention?.questions ?? 0) +
      (session.attention?.other ?? 0) +
      Number(call !== null) +
      inputs,
    account: sessionAccountIdentity(accounts, session),
    cue,
    projection: useExploreSessionState(session.id).projection,
    pending: useSessionObligations(session.id).pending,
    runningCalls: useRunningChildCallsCount(session.id),
    uncached: !active && sync.phase !== "live" && !cached,
    schedule: useScheduleHint(session.next_schedule_ms),
  };
}

export type DesktopSessionRowFacts = ReturnType<typeof useDesktopSessionRowFacts>;
