// Isolated fixture only: project folder writes synchronously through the same
// pure mutators, without adopting a live product sync owner or credentials.
import { renderDesktopSidebarPreview } from "./desktopSidebarBrowserChecks";
import { sessionFolderMutators } from "../sessionFolders";
import { foldersSync } from "../store/replica";
import { rt, setInteractiveState } from "../store/state";

export async function renderMovePickPreview() {
  const preview = await renderDesktopSidebarPreview(true);
  const originalMutate = foldersSync.mutate;
  foldersSync.mutate = ((name, args) => {
    const mutate = sessionFolderMutators[name] as (
      value: typeof rt.state.sessionFolders,
      args: unknown,
    ) => typeof rt.state.sessionFolders;
    setInteractiveState({ ...rt.state, sessionFolders: mutate(rt.state.sessionFolders, args) });
  }) as typeof foldersSync.mutate;
  return {
    ...preview,
    addPairTargets() {
      const value = rt.state.sessionFolders;
      setInteractiveState({
        ...rt.state,
        sessionFolders: {
          ...value,
          folders: [
            ...value.folders,
            ...Array.from({ length: 27 }, (_, index) => ({
              id: `move-extra-${index}`,
              name: `Folder ${index + 1}`,
              parent: null,
              position: index + 2,
              project: null,
            })),
          ],
        },
      });
    },
    cleanup() {
      foldersSync.mutate = originalMutate;
      preview.cleanup();
    },
  };
}
