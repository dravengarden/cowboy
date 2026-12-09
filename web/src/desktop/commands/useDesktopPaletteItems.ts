import { sidebarSessionParents } from "../../sessionTree";
import { useMemo, useSyncExternalStore } from "react";
import { draftRepository } from "../../documents/store";
import { useStoreSelector } from "../../store";
import { liveDrafts } from "../../trashModel";
import { useDesktopVisits } from "../sessionVisits";
import { useDesktopCommands } from "./commandRegistryStore";
import { desktopPaletteItems } from "./desktopPaletteItems";

export function useDesktopPaletteItems(includeWorkspace: boolean) {
  const registry = useDesktopCommands();
  const sessions = useStoreSelector((snapshot) => snapshot.sessions);
  const sessionFolders = useStoreSelector((snapshot) => snapshot.sessionFolders);
  const parents = useMemo(() => sidebarSessionParents(sessions, sessionFolders), [sessions, sessionFolders]);
  const folders = useStoreSelector((snapshot) => snapshot.trashFolders);
  const repository = draftRepository();
  // The application already owns the refresh lifecycle. A picker only
  // observes the existing library; opening it adds no API polling.
  const library = useSyncExternalStore(repository.subscribe, repository.get, repository.get);
  const visits = useDesktopVisits();
  const items = useMemo(
    () =>
      desktopPaletteItems({
        commands: registry.commands,
        sessions: includeWorkspace ? sessions : [],
        parents,
        drafts: includeWorkspace ? liveDrafts(library.entries, folders) : [],
        visits,
      }),
    [registry.commands, includeWorkspace, sessions, parents, library.entries, folders, visits],
  );
  return { registry, items };
}
