import { usePinnedDocLibrary } from "../../pinnedDocs/library";
import { liveSidebarDocs } from "../../pinnedDocs/model";
import { useDelegatedReviews } from "../../pinnedDocs/useDelegatedReviews";
import { usePinnedDocSwitcher } from "../../pinnedDocs/usePinnedDocSwitcher";
import { sidebarSessionParents } from "../../sessionTree";
import { useMemo, useSyncExternalStore } from "react";
import { draftRepository } from "../../documents/store";
import { sessionTurnActivityAt, useStoreSelector } from "../../store";
import { useProviderLabels } from "../../providerDisplayName";
import { useActiveTheme } from "../../ui/themes/runtime";
import { themeById } from "../../ui/themes/registry";
import { liveDrafts } from "../../trashModel";
import { useDesktopVisits } from "../sessionVisits";
import { useDesktopCommands } from "./commandRegistryStore";
import { desktopPaletteItems } from "./desktopPaletteItems";

export function useDesktopPaletteItems(includeWorkspace: boolean) {
  const registry = useDesktopCommands();
  const pinned = usePinnedDocSwitcher();
  const delegated = useDelegatedReviews(includeWorkspace ? pinned.sessionId : undefined);
  const allDocs = usePinnedDocLibrary();
  const sessions = useStoreSelector((snapshot) => snapshot.sessions);
  const sessionFolders = useStoreSelector((snapshot) => snapshot.sessionFolders);
  const parents = useMemo(
    () => sidebarSessionParents(sessions, sessionFolders),
    [sessions, sessionFolders],
  );
  const folders = useStoreSelector((snapshot) => snapshot.trashFolders);
  const options = useStoreSelector((snapshot) => snapshot.configOptions);
  const catalog = useProviderLabels();
  const appearance = useActiveTheme();
  const themeValue = themeById(appearance.id)?.name ?? appearance.id;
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
        folders: sessionFolders,
        options,
        activityAt: sessionTurnActivityAt,
        settingValues: { "stage.ut": themeValue },
        drafts: includeWorkspace ? liveDrafts(library.entries, folders) : [],
        visits,
        sidebarDocs: includeWorkspace ? liveSidebarDocs(allDocs, folders) : [],
        activeDocs: includeWorkspace ? pinned.docs : [],
        delegatedChildren: includeWorkspace ? delegated.children : [],
        preferredDocId: pinned.preferred?.id,
        activeSpec:
          includeWorkspace && pinned.sessionId && pinned.changeId
            ? {
                sessionId: pinned.sessionId,
                changeId: pinned.changeId,
                title: pinned.spec?.title ?? pinned.changeId,
                ...(pinned.spec?.path ? { path: pinned.spec.path } : {}),
              }
            : undefined,
      }),
    [
      registry.commands,
      includeWorkspace,
      sessions,
      parents,
      library.entries,
      folders,
      sessionFolders,
      options,
      catalog,
      themeValue,
      visits,
      allDocs,
      pinned.pins,
      delegated.children,
      pinned.preferred?.id,
      pinned.sessionId,
      pinned.spec,
    ],
  );
  return { registry, items, openPinnedReview: pinned.open };
}
