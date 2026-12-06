import { KeyboardDoubleArrowLeft, KeyboardDoubleArrowRight } from "@mui/icons-material";
import { Box, Stack } from "@mui/material";
import type { AppSidebarHeaderProps } from "../../app/AppSidebarAndDrawer";
import { DesktopNavigator, type DesktopNavigatorProps } from "../sidebar/DesktopNavigator";
import { DesktopSessionsRailView } from "../DesktopSessionsRail";
import { useDesktopStage } from "./stageContext";
import { useCockpitNavigator } from "./useCockpitNavigator";
import { DesktopStageSplitter } from "./DesktopStageSplitter";
import { useDesktopAttention } from "../attention/attentionContext";
import { ChromeAction, uiSize } from "../../ui";
import {
  DesktopExtensionsActivity,
  DesktopRailGlobalActions,
  DesktopSettingsAction,
} from "../DesktopGlobalActions";
import { SessionRailStatus } from "../../SessionRowTitle";

/** v4's desktop Navigator slot. Its view state is controlled by the same
 * stage command owner as the title menu; no Mobile drawer is mounted here. */
export function AppCockpitSidebarChrome({
  navigator,
  openSettings,
}: {
  navigator: DesktopNavigatorProps;
  openSettings: AppSidebarHeaderProps["openSettings"];
}): React.JSX.Element {
  const stage = useDesktopStage();
  const { groups, create } = useCockpitNavigator(navigator.onNew);
  const attention = useDesktopAttention();
  const pick = (id: string) => {
    attention?.cancelAutoReturn();
    stage.nav.pick(id);
  };
  const shown = stage.geometry.sidebarW > 0;
  return (
    <>
      {stage.geometry.railW > 0 && (
        <Box
          sx={{
            width: stage.geometry.railW,
            minWidth: 0,
            flexShrink: 0,
            "& > nav": { width: "100%" },
          }}
        >
          <DesktopSessionsRailView
            groups={groups}
            activeId={stage.rootKey}
            allowNewSession
            onPick={pick}
            onNew={navigator.onNew}
            onExpand={() => stage.revealSidebar("workspace")}
            onViewChange={stage.revealSidebar}
            expandButton={
              <ChromeAction
                icon={<KeyboardDoubleArrowRight />}
                label="Expand Sessions"
                shortcut="␣ZS"
                onClick={stage.toggleSidebar}
              />
            }
            footer={
              <DesktopRailGlobalActions
                sessionId={stage.root?.id}
                machineId={stage.root?.machine_id}
                onOpenSettings={() => openSettings("settings")}
              />
            }
            renderStatus={(session) => <SessionRailStatus session={session} />}
          />
        </Box>
      )}
      <Stack
        data-cockpit-navigator
        data-desktop-pane="sessions"
        data-desktop-region="sessions.list"
        data-desktop-reorderable="true"
        data-desktop-focus-default
        data-desktop-pane-collapsed={shown ? undefined : "true"}
        tabIndex={-1}
        hidden={!shown}
        sx={{
          width: stage.geometry.sidebarW,
          display: shown ? "flex" : "none",
          flexShrink: 0,
          height: "100%",
          minWidth: 0,
          overflow: "hidden",
        }}
      >
        <Stack
          data-desktop-pane-header
          direction="row"
          alignItems="center"
          gap={uiSize(4)}
          sx={{
            minHeight: uiSize(36),
            flexShrink: 0,
            px: uiSize(5),
            borderBottom: 1,
            borderColor: "divider",
            overflowX: "auto",
            "@media (display-mode: window-controls-overlay)": {
              pl: "calc(env(titlebar-area-x, 0px) + 12px)",
              WebkitAppRegion: "drag",
            },
          }}
        >
          <Box
            component="span"
            data-desktop-pane-dot
            sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "primary.main", opacity: 0 }}
          />
          {shown && (
            <DesktopExtensionsActivity
              sessionId={stage.root?.id}
              machineId={stage.root?.machine_id}
            />
          )}
          <Box sx={{ flex: 1 }} />
          {shown && <DesktopSettingsAction onOpenSettings={() => openSettings("settings")} />}
          <ChromeAction
            icon={<KeyboardDoubleArrowLeft />}
            label="Fold Sessions"
            shortcut="␣ZS"
            onClick={stage.toggleSidebar}
          />
        </Stack>
        <DesktopNavigator
          {...navigator}
          desktop
          view={stage.navigatorView}
          onViewChange={stage.setNavigatorView}
          onPick={pick}
          onCreate={create}
          hideTitle={false}
          desktopHeaderActions={null}
        />
      </Stack>
      {shown && <DesktopStageSplitter id="sidebar" />}
    </>
  );
}
