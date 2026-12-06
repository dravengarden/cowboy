import { useEffect, useRef } from "react";
import { useOptionalDesktopCommands } from "../commands/DesktopCommandProvider";
import { desktopLeaderSequence } from "../commands/workspaceShortcuts";

/** Register with the existing leader router rather than arming a second leader. */
export function useReviewCommands(region: string, actions: { copy: () => void; files?: () => void }) {
  const register = useOptionalDesktopCommands()?.register;
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (!register) return;
    const commands = [
      register({ id: region + ".copyNotes", title: "Copy review notes", group: "Review", regions: [region], sequence: desktopLeaderSequence("Y"), run: () => latest.current.copy() }),
      ...(latest.current.files ? [register({ id: region + ".files", title: "Switch artifact file", group: "Review", regions: [region], sequence: desktopLeaderSequence("F"), run: () => latest.current.files?.() })] : []),
    ];
    return () => commands.forEach(dispose => dispose());
  }, [region, register]);
}
