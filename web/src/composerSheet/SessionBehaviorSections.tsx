import { Divider } from "@mui/material";
import { SessionToolsSection } from "../AgentToolsPanel";
import { SessionDelegationSection } from "../delegation/SessionDelegationSection";
import { isManagedChild } from "../managedCalls";
import type { ConfigOption, SessionMeta } from "../protocol";
import { SessionContextSettings } from "../SessionContextSettings";

/** How the session works beside its agent configuration: linked context,
 *  Tools, and for eligible planning sessions, Delegation. A managed child
 *  is configured by its caller and shows none of them. */
export function SessionBehaviorSections({
  session,
  options,
}: {
  session: SessionMeta;
  options: readonly ConfigOption[];
}): React.JSX.Element | null {
  if (isManagedChild(session)) return null;
  return (
    <>
      {/* Right under the Agent block: model and reasoning apply in place;
          another subscription or Provider is a Switch with Back. */}
      <SessionContextSettings session={session} />
      <Divider />
      <SessionToolsSection sessionId={session.id} />
      <SessionDelegationSection sessionId={session.id} options={options} divider />
    </>
  );
}
