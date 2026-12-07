import {
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  OpenInNewOutlined,
  Refresh,
  SwapHorizOutlined,
} from "@mui/icons-material";
import { Box } from "@mui/material";
import { ChromeAction, Text, UI_FONT_FAMILY, UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize, useUiTokens } from "../../ui";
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
        <Box
          component="span"
          data-pane-target={target ? (stage.prompt.state.pinned ? "pinned" : "true") : undefined}
          title={
            target
              ? stage.prompt.state.pinned
                ? "Prompt target (pinned)"
                : "Prompt target"
              : focused
                ? "Focused pane"
                : undefined
          }
          sx={{
            display: "inline-flex",
            alignItems: "center",
            px: uiSize(4),
            py: uiSize(1),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.md,
            fontWeight: UI_WEIGHT.strong,
            lineHeight: 1.2,
            flexShrink: 0,
            ...(target && stage.prompt.state.pinned
              ? {
                  bgcolor: tokens.tones.warning.bg,
                  color: tokens.tones.warning.fg,
                  border: `1px solid ${tokens.tones.warning.border}`,
                }
              : target || focused
                ? {
                    bgcolor: tokens.accent.softBg,
                    color: tokens.accent.fg,
                    border: `1px solid ${tokens.accent.softBorder}`,
                  }
                : {
                    bgcolor: "transparent",
                    color: tokens.text.muted,
                    border: "1px solid transparent",
                  }),
          }}
        >
          [{pane.id}]
        </Box>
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
