import { useDesktopInsertCommand } from "../editorInsert";
import { useMemo, useRef, useState } from "react";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { type DesktopCommand, useDesktopCommand } from "./DesktopCommandProvider";
import { DesktopCommandPalette } from "./DesktopCommandPalette";
import { useDesktopLeaderOptional } from "./leaderContext";
import { DesktopRecentDialog } from "./DesktopRecentDialog";
import type { DesktopRecentItem } from "../sessionVisits";
import { DesktopShortcutsDialog } from "./DesktopShortcutsDialog";
import { DesktopLeaderMenu } from "./DesktopLeaderMenu";
import { DesktopHintLayer } from "./DesktopHintLayer";
import { DesktopSpatialHintOverlay } from "./DesktopSpatialHintOverlay";
import { spatialHintJumpCommand } from "./spatialHintJump";
import { buildWorkspaceCommands, type CommandHostState } from "./workspaceCommands";

function DesktopCommandRegistration({ command }: { command: DesktopCommand }): null {
  useDesktopCommand(command);
  return null;
}

export function DesktopCommandHost({
  onNewSession,
  onOpenSettings,
  recent = [],
  onOpenRecent,
  onRenameSession,
  draftOpen = false,
}: {
  onNewSession: () => void;
  onOpenSettings: () => void;
  /** The jump list without the current item, newest first (sessionVisits). */
  recent?: readonly DesktopRecentItem[];
  onOpenRecent?: (key: string) => void;
  /** Rename the current Session; absent while no Session is open. */
  onRenameSession?: (() => void) | undefined;
  /** A Draft, not a Session, is the workspace item. */
  draftOpen?: boolean;
}): React.JSX.Element {
  const workspace = useDesktopWorkspace();
  useDesktopInsertCommand(draftOpen, workspace.focusRegion);
  const leader = useDesktopLeaderOptional();
  const [paletteScope, setPaletteScope] = useState<"all" | "sessions" | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const openRecent = (key: string): void => {
    onOpenRecent?.(key);
    requestAnimationFrame(() =>
      workspace.focusRegion(
        workspace.collapsedPanes.prompt && !key.startsWith("draft:")
          ? "conversation.transcript"
          : "prompt.composer",
      ),
    );
  };
  const hostState: CommandHostState = {
    workspace,
    draftOpen,
    onNewSession,
    onOpenSettings,
    recent,
    onOpenRecent,
    onRenameSession,
    leader,
    openPalette: (scope = "all") => setPaletteScope(scope),
    openShortcuts: () => setShortcutsOpen(true),
    openRecentDialog: () => setRecentOpen(true),
    openRecent,
  };
  const live = useRef(hostState);
  live.current = hostState;
  const commands = useMemo(
    () => buildWorkspaceCommands(live),
    [draftOpen, workspace.collapsedPanes],
  );

  return (
    <>
      <DesktopSpatialHintOverlay command={spatialHintJumpCommand} />
      {commands.map((command) => (
        <DesktopCommandRegistration key={command.id} command={command} />
      ))}
      <DesktopLeaderMenu />
      <DesktopHintLayer />
      <DesktopShortcutsDialog open={shortcutsOpen} onClose={(): void => setShortcutsOpen(false)} />
      <DesktopRecentDialog
        open={recentOpen}
        items={recent}
        onClose={(): void => setRecentOpen(false)}
        onOpen={(key): void => live.current.openRecent(key)}
      />
      {paletteScope !== null && (
        <DesktopCommandPalette
          initialScope={paletteScope}
          onOpenItem={onOpenRecent}
          onClose={(): void => setPaletteScope(null)}
        />
      )}
    </>
  );
}
