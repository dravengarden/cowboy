import {
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  OpenInNewOutlined,
  Refresh,
  SwapHorizOutlined,
} from "@mui/icons-material";
import { Box } from "@mui/material";
import { ChromeAction, StatusGlyph, Text, UI_WEIGHT, uiSize, useUiTokens } from "../../ui";
import type { PaneSlot } from "../stage/tilingStore";
import { activePaneSurface } from "../stage/tilingStore";
import { useDesktopStage } from "./stageContext";
import { detachableSession, useStageDetach } from "./useAgentsGroupController";

export function PaneHeaderChrome({ pane }: { pane: PaneSlot }) {
  const stage = useDesktopStage();
  const detach = useStageDetach(stage);
  const tokens = useUiTokens();
  const surface = activePaneSurface(pane);
  const session = surface?.sessionId ? stage.sessions.get(surface.sessionId) : undefined;
  const child = detachableSession(stage, pane.id);
  const focused = stage.state.focusedPaneId === pane.id;
  const target = surface?.kind === "session" && surface.sessionId === stage.prompt.bound?.sessionId;
  const zoomed = stage.state.zoomedPaneId === pane.id;
  const title =
    surface?.kind === "session"
      ? (session?.title ?? "Session unavailable")
      : surface?.kind === "review"
        ? "Code review"
        : (surface?.kind ?? "Empty pane");
  return (
    <Box
      data-desktop-pane-header
      data-cockpit-pane-header={pane.id}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(5),
        minWidth: 0,
        flexShrink: 0,
        height: uiSize(36),
        px: uiSize(6),
        bgcolor: tokens.surface.subtle,
        borderBottom: `1px solid ${tokens.border.subtle}`,
      }}
    >
      <Box sx={{ display: "flex", minWidth: 0, alignItems: "center", gap: uiSize(5), flex: 1 }}>
        <Text role="mono" weight={UI_WEIGHT.strong} tone={focused ? "accent" : "muted"}>
          [{pane.id}]
        </Text>
        <Box
          component="span"
          data-desktop-pane-dot
          sx={{
            width: uiSize(6),
            height: uiSize(6),
            borderRadius: "50%",
            bgcolor: focused ? tokens.accent.main : tokens.border.strong,
            flexShrink: 0,
          }}
        />
        {target && <StatusGlyph status={stage.prompt.state.pinned ? "target-pinned" : "target"} />}
        <Text
          role="caption"
          truncate
          sx={{ textTransform: surface?.kind === "session" ? "none" : "capitalize" }}
        >
          {title}
        </Text>
      </Box>
      {!stage.root?.system && (
        <Box
          data-desktop-pane-action-rail
          sx={{
            minWidth: 0,
            display: "flex",
            overflowX: "auto",
            overflowY: "hidden",
            flexShrink: 1,
            gap: uiSize(4),
            "& > *": { flexShrink: 0 },
          }}
        >
          {session && !session.system && (
            <ChromeAction
              icon={<Refresh />}
              label={`Reload ${session.title}`}
              shortcut="␣TL"
              inScope={focused}
              onClick={() => stage.reloadPane(pane.id)}
            />
          )}
          <ChromeAction
            icon={zoomed ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            label={zoomed ? "Restore panes" : "Zoom pane"}
            shortcut="␣WZ"
            active={zoomed}
            inScope={focused}
            onClick={() => stage.toggleZoom(pane.id)}
          />
          {stage.visiblePanes.length > 1 && (
            <ChromeAction
              icon={<SwapHorizOutlined />}
              label="Swap with master"
              shortcut="␣WM"
              inScope={focused}
              onClick={() => stage.swapPane(pane.id)}
            />
          )}
          {child && (
            <ChromeAction
              icon={<OpenInNewOutlined />}
              label="Detach to Sessions"
              shortcut="␣WD"
              inScope={focused}
              disabled={detach.busy}
              onClick={() => void detach.detach(child.id)}
            />
          )}
          <ChromeAction
            icon={<CloseOutlined />}
            label="Close pane"
            shortcut="␣WX"
            inScope={focused}
            onClick={() => stage.closePane(pane.id)}
          />
        </Box>
      )}
    </Box>
  );
}
