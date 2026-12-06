import { memo } from "react";
import { ComposerWorkspace } from "../Composer";
import type { ComposerWorkspaceProps } from "../composer/contracts";
import { ManagedChildNotice } from "../managedCalls/ManagedChildNotice";
import { useMobileManagedChildParent } from "./shell/mobileShellStore";

export const MobileComposer = memo(function MobileComposer({
  sessionId,
  status,
  autoFocus = false,
  onSubmitted,
}: Omit<ComposerWorkspaceProps, "variant">): React.JSX.Element {
  // A managed child is controlled by its parent's call, never this Prompt.
  const parent = useMobileManagedChildParent(sessionId);
  if (parent !== null) return <ManagedChildNotice parent={parent} child={sessionId} />;
  return (
    <ComposerWorkspace
      sessionId={sessionId}
      status={status}
      autoFocus={autoFocus}
      onSubmitted={onSubmitted}
      variant="overlay"
      surface="mobile"
    />
  );
});
