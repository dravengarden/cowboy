import { fitSidePanes, STAGE_MIN_WIDTH, type TilingState } from "../stage/tilingStore";

export const COLLAPSED_NAV_WIDTH = 56;

export function cockpitGeometry(
  state: TilingState,
  viewportW: number,
  scale: number,
  hasPrompt: boolean,
  forceSidebarOpen: boolean,
) {
  const designW = Math.max(0, viewportW / scale);
  const fullStage = state.zoomedPaneId !== null || state.zenRestore !== null;
  const sidebar = !fullStage && state.chrome.sidebar;
  const prompt = !fullStage && state.chrome.prompt && hasPrompt;
  // The stage's reservation includes the 1px hairlines at the actual UI scale.
  const fit = fitSidePanes({
    viewportW: Math.max(0, designW - 2 / scale),
    sidebarW: sidebar ? state.sidebarWidth : 0,
    promptW: prompt ? state.promptWidth : 0,
    forceSidebarOpen,
  });
  const collapsed = !fullStage && (!sidebar || fit.sidebarAutoFolded);
  // A collapsed rail also consumes space. If even it cannot fit, put the
  // restore action in the stage header rather than steal the stage floor.
  const railW =
    collapsed && designW - STAGE_MIN_WIDTH >= COLLAPSED_NAV_WIDTH ? COLLAPSED_NAV_WIDTH : 0;
  const fitted = railW
    ? fitSidePanes({
        viewportW: Math.max(0, designW - railW - 1 / scale),
        sidebarW: 0,
        promptW: prompt ? state.promptWidth : 0,
      })
    : fit;
  return {
    sidebarW: fitted.sidebarW * scale,
    promptW: fitted.promptW * scale,
    railW: railW * scale,
    sidebarAutoFolded: fit.sidebarAutoFolded,
    sidebarCollapsed: collapsed,
    fullStage,
  };
}

export type StageSplit = "columns" | "rows" | "sidebar" | "prompt";

export function stageResizePatch(
  state: TilingState,
  split: StageSplit,
  delta: number,
  extent: number,
  scale: number,
): Partial<Pick<TilingState, "columnRatio" | "rowRatio" | "sidebarWidth" | "promptWidth">> {
  switch (split) {
    case "columns":
      return { columnRatio: state.columnRatio + delta / Math.max(1, extent) };
    case "rows":
      return { rowRatio: state.rowRatio + delta / Math.max(1, extent) };
    case "sidebar":
      return { sidebarWidth: Math.min(600, Math.max(240, state.sidebarWidth + delta / scale)) };
    case "prompt":
      return { promptWidth: Math.min(1000, Math.max(340, state.promptWidth + delta / scale)) };
  }
}
