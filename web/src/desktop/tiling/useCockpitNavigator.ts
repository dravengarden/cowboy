import { useMemo } from "react";
import { useAppRailFolderSlice } from "../../app/useAppChromeStore";
import { buildSessionTree, displayedSessionOrder } from "../../sessionTree";
import { liveDrafts } from "../../trashModel";
import { NO_COLLAPSED_FOLDERS } from "../../SessionList";
import { sessionsRailGroups } from "../sessionsRailGroups";
import { draftRepository } from "../../documents/store";
import { defaultDraftTitle } from "../../documents/defaultDraftTitle";
import { documentNotice } from "../../documents/DocumentNotifications";
import type { NavigatorCreateKind } from "../sidebar/DesktopCreateMenu";
import { useDesktopStage } from "./stageContext";

export function useCockpitNavigator(onNew: () => void) {
  const stage = useDesktopStage();
  const { railFolders, railTrashFolders, workspaceOrder } = useAppRailFolderSlice();
  const groups = useMemo(() => {
    if (stage.geometry.railW === 0) return [];
    const sessions = displayedSessionOrder([...stage.sessions.values()]);
    const rows = buildSessionTree(
      sessions,
      railFolders,
      NO_COLLAPSED_FOLDERS,
      liveDrafts(stage.drafts, railTrashFolders),
      workspaceOrder,
    ).rows;
    return sessionsRailGroups(rows, stage.rootKey);
  }, [
    stage.geometry.railW,
    stage.sessions,
    stage.drafts,
    stage.rootKey,
    railFolders,
    railTrashFolders,
    workspaceOrder,
  ]);
  function create(kind: NavigatorCreateKind) {
    if (kind === "session") onNew();
    else if (kind === "folder") {
      stage.revealSidebar("workspace");
      requestAnimationFrame(() =>
        document.querySelector("[data-desktop-region='sessions.list'] ul")?.dispatchEvent(
          new CustomEvent("cowboy:desktop-folders", {
            cancelable: true,
            detail: { action: "newFolder", row: null },
          }),
        ),
      );
    } else if (kind === "draft") {
      const origin = stage.rootKey;
      void draftRepository()
        .create(defaultDraftTitle())
        .then((id) => {
          if (stage.rootKey === origin) stage.nav.pick(`draft:${id}`);
        })
        .catch((error: Error) => documentNotice(error.message));
    }
  }
  return { groups, create };
}
