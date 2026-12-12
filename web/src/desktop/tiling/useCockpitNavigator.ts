import { usePinnedDocLibrary } from "../../pinnedDocs/library";
import { liveSidebarDocs } from "../../pinnedDocs/model";
import { useMemo } from "react";
import { useAppRailFolderSlice } from "../../app/useAppChromeStore";
import { buildSessionTree, displayedSessionOrder } from "../../sessionTree";
import { liveDrafts } from "../../trashModel";
import { NO_COLLAPSED_FOLDERS } from "../../SessionList";
import { sessionsRailGroups } from "../sessionsRailGroups";
import { useStageFleetSnapshot } from "./stageFleet";
import { useDesktopStage } from "./stageContext";

export function useCockpitNavigator() {
  const stage = useDesktopStage();
  const { railFolders, railTrashFolders, workspaceOrder } = useAppRailFolderSlice();
  const pinnedDocs = usePinnedDocLibrary();
  const fleet = useStageFleetSnapshot(stage.fleet, stage.geometry.railW !== 0);
  const groups = useMemo(() => {
    if (stage.geometry.railW === 0) return [];
    const sessions = displayedSessionOrder([...fleet.values()]);
    const rows = buildSessionTree(
      sessions,
      railFolders,
      NO_COLLAPSED_FOLDERS,
      liveDrafts(stage.drafts, railTrashFolders),
      workspaceOrder,
      {},
      liveSidebarDocs(pinnedDocs, railTrashFolders),
    ).rows;
    return sessionsRailGroups(rows, stage.rootKey);
  }, [
    stage.geometry.railW,
    fleet,
    stage.drafts,
    stage.rootKey,
    railFolders,
    railTrashFolders,
    workspaceOrder, pinnedDocs,
  ]);
  return { groups };
}
