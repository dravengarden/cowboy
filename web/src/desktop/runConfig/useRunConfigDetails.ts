import { useProviderLabels } from "../../providerDisplayName";
import { providerName } from "../../providerPresentation";
import { sessionAccountIdentity } from "../../accountIdentity";
import type { SessionMeta } from "../../protocol";
import { useSessionContext } from "../../sessionContext";
import { useHistorySession } from "../../sessionHistory";
import { useSubscriptionAccounts } from "../../subscriptionAccounts";
import { runConfigLinkedCount } from "./runConfigFacts";

/** Header identity and count from the session's own binding and shared
 * context read/announcement cache, not the current Provider defaults. */
export function useRunConfigDetails(sessionId: string, session: SessionMeta | undefined) {
  useProviderLabels();
  const { data: accounts } = useSubscriptionAccounts();
  const { data: context } = useSessionContext(sessionId, !!session, false);
  const forkOnly = useHistorySession(sessionId);
  return {
    sessionTitle: session?.title || sessionId,
    providerLabel:
      session &&
      providerName(session.provider, session.provider_version, session.provider_generation_digest),
    accountLabel: session?.provider_account_id
      ? sessionAccountIdentity(accounts, session).short
      : undefined,
    linkedCount: runConfigLinkedCount(context),
    replaceDisabled: !context || !session,
    forkOnly,
  };
}
