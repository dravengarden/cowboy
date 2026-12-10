import { useEffect, useRef } from "react";
import type { SidebarView } from "../desktop/sidebar/sidebarViews";
import { folderAncestors, sessionFolderById } from "../sessionFolders";
import { folderIdFromRowKey } from "../sessionTree";
import type { useSessionListState } from "../sessions/useSessionListState";
import { REVEAL_RENAME_ROW } from "./renameRouting";

/** The existing Navigator owns folds and view selection, not the editor.
 * Do not pick/navigate the workspace item merely to rename it. */
export function useRevealRenameRow(
  desktop: boolean,
  state: ReturnType<typeof useSessionListState>,
  onViewChange: (view: SidebarView) => void,
) {
  const live = useRef({ state, onViewChange });
  live.current = { state, onViewChange };
  useEffect(() => {
    if (!desktop) return undefined;
    const reveal = (event: Event) => {
      const key = (event as CustomEvent<string>).detail;
      const { state, onViewChange } = live.current;
      onViewChange("workspace");
      const folderId = folderIdFromRowKey(key);
      const draft = state.treeDrafts.find((item) => `draft:${item.id}` === key);
      const parent = folderId
        ? sessionFolderById(state.sessionFolders, folderId)?.parent
        : draft?.parent_id;
      if (parent)
        state.setFolderCollapsed([parent, ...folderAncestors(state.sessionFolders, parent)], false);
      if (!folderId && !draft) {
        state.revealSession(key);
        const parentSession = state.tree.parentOf.get(key);
        if (parentSession) state.revealChildren(parentSession);
      }
    };
    window.addEventListener(REVEAL_RENAME_ROW, reveal);
    return () => window.removeEventListener(REVEAL_RENAME_ROW, reveal);
  }, [desktop]);
}
