import { useMemo } from "react";
import { useDesktopCommand } from "../desktop/commands/DesktopCommandProvider";

/** The legacy document library provides a route back to Sessions. */
export function DraftCommands({ close }: { close: () => void }): null {
  useDesktopCommand(
    useMemo(() => ({
      id: "draft.sessions",
      title: "Open Sessions",
      group: "Drafts",
      run: close,
    }), [close]),
  );
  return null;
}
