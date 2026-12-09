import { useContext } from "react";
import { DesktopCommandContext, useDesktopCommand } from "../commands/commandRegistryStore";
import type { DesktopCommand } from "../commands/desktopCommandHelpers";
import { desktopCompositionActive } from "../commands/keyIntent";
import { desktopLeaderSequence } from "../commands/workspaceShortcuts";

export function reviewCommand(
  region: "cockpit.doc" | "cockpit.artifact",
  id: string,
  title: string,
  binding: Pick<DesktopCommand, "shortcut" | "sequence" | "vimSequence">,
  run: () => void,
  enabled: () => boolean = () => true,
): DesktopCommand {
  const when = () => !desktopCompositionActive() && enabled();
  return {
    id: `${region}.${id}`,
    title,
    group: "Review",
    regions: [region],
    ...binding,
    consumeWhenDisabled: true,
    when,
    run: () => {
      if (when()) run();
    },
  };
}

const RegisteredCommand = ({ command }: { command: DesktopCommand }) => {
  useDesktopCommand(command);
  return null;
};

/** Isolated reader fixtures may omit the Desktop host. Production commands
 * are mounted through the same registry as the rest of the Desktop. */
export function ReviewCommands({
  commands,
  enabled,
}: {
  commands: readonly DesktopCommand[];
  enabled: boolean;
}) {
  const registry = useContext(DesktopCommandContext);
  return enabled && registry
    ? commands.map((command) => <RegisteredCommand key={command.id} command={command} />)
    : null;
}

export function reviewLeader(key: string) {
  return { sequence: desktopLeaderSequence(key) };
}
