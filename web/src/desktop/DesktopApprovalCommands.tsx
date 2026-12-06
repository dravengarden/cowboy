import { useContext, useSyncExternalStore } from "react";
import { Keycap } from "../ui/primitives/Keycap";
import { useDesktopAttention } from "./attention/attentionContext";
import { approvalChoicePaths } from "./attention/approvalKeys";
import { useApprovalCommands } from "./attention/useApprovalCommands";
import { LeaderKeycap } from "./commands/DesktopKeycap";
import { DesktopCommandContext } from "./commands/commandRegistryStore";
import { desktopLeaderGroupKey } from "./commands/workspaceShortcuts";

export interface DesktopApprovalChoice {
  label: string;
  kind?: string | undefined;
  disabled?: boolean | undefined;
  run: () => void;
}

/** Compatibility with the folded Conversation's old Composer overlay. Its
 * index is just a lookup identity; the live keycap and command are letters.
 * New stage docks use the Provider kind directly and share one Answer target. */
export function DesktopApprovalCommands({
  choices,
  available,
  promptKey = "",
}: {
  choices: readonly DesktopApprovalChoice[];
  available: boolean;
  promptKey?: string;
}): null {
  const stageOwned = useDesktopAttention() !== null;
  const paths = approvalChoicePaths(choices);
  useApprovalCommands(
    promptKey,
    choices.flatMap((choice, index) => {
      const path = paths[index];
      return path
        ? [
            {
              id: `approval.choice.${String(index + 1)}`,
              title: choice.label,
              path,
              available: available && !choice.disabled,
              run: choice.run,
            },
          ]
        : [];
    }),
    !stageOwned,
    true,
  );
  return null;
}

const NO_SUBSCRIBE = (): (() => void) => () => undefined;

function LegacyApprovalKeycap({
  index,
  available,
  onPrimary,
}: {
  index: number;
  available: boolean;
  onPrimary: boolean;
}): React.JSX.Element {
  const registry = useContext(DesktopCommandContext);
  const read = () => {
    const command = registry
      ?.getSnapshot()
      .find((candidate) => candidate.id === `approval.choice.${String(index + 1)}`);
    const path = command && desktopLeaderGroupKey(command);
    return path?.group === "a" ? `A${path.key.toUpperCase()}` : null;
  };
  const path = useSyncExternalStore(registry?.subscribe ?? NO_SUBSCRIBE, read, read);
  return path ? (
    <LeaderKeycap leaderKey={path} scopeAvailable={available} onPrimary={onPrimary} />
  ) : (
    <Keycap keys="␣A" size="xs" state="inactive" />
  );
}

export function DesktopApprovalKeycap({
  path,
  index,
  available,
  onPrimary = false,
}: {
  path?: string | null | undefined;
  index?: number | undefined;
  available: boolean;
  onPrimary?: boolean;
}): React.JSX.Element | null {
  if (path)
    return <LeaderKeycap leaderKey={path} scopeAvailable={available} onPrimary={onPrimary} />;
  if (index !== undefined)
    return <LegacyApprovalKeycap index={index} available={available} onPrimary={onPrimary} />;
  return null;
}
