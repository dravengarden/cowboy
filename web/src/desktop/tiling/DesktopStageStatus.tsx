import { Box } from "@mui/material";
import { useLayoutEffect, useMemo } from "react";
import { useDesktopAttentionSummary } from "../attention";
import { DesktopStatusLine } from "../DesktopStatusLine";
import { useDesktopLeaderOptional } from "../commands/leaderContext";
import { useDesktopStage } from "./stageContext";
import {
  DESKTOP_STATUS_CLEARANCE_PROPERTY,
  DESKTOP_STATUS_LINE_HEIGHT,
  desktopStatusLineZIndex,
  useTopDesktopFocusLayer,
} from "../desktopLayerFocusStore";
import { uiSize } from "../../ui/tokens/designTokens";

function useStatusClearance(visible: boolean): void {
  useLayoutEffect(() => {
    if (!visible) return;
    const style = document.documentElement.style;
    const previous = style.getPropertyValue(DESKTOP_STATUS_CLEARANCE_PROPERTY);
    style.setProperty(DESKTOP_STATUS_CLEARANCE_PROPERTY, uiSize(DESKTOP_STATUS_LINE_HEIGHT));
    return () => {
      if (previous) style.setProperty(DESKTOP_STATUS_CLEARANCE_PROPERTY, previous);
      else style.removeProperty(DESKTOP_STATUS_CLEARANCE_PROPERTY);
    };
  }, [visible]);
}

export function DesktopStageStatus() {
  const stage = useDesktopStage();
  const topLayer = useTopDesktopFocusLayer();
  // Respect Zen's resting chrome choice, but never hide an active layer's
  // context and keys. The observer remains live even when resting chrome is off.
  const visible = stage.state.chrome.statusLine || topLayer !== undefined;
  useStatusClearance(visible);
  const attention = useDesktopAttentionSummary();
  const openLeader = useDesktopLeaderOptional()?.open;
  const target = stage.prompt.state.target;
  const prompt = stage.prompt.bound ? stage.sessions.get(stage.prompt.bound.sessionId) : undefined;
  const name =
    target?.sessionId === stage.root?.id
      ? "MAIN"
      : (stage.sessions.get(target?.sessionId ?? "")?.title.toUpperCase() ?? "UNAVAILABLE");
  const layoutLabel = stage.standalone
    ? "STANDALONE"
    : stage.root
      ? stage.state.zoomedPaneId
        ? `ZOOM:${stage.state.zoomedPaneId}`
        : `GRID:${stage.state.preset.toUpperCase()}`
      : undefined;
  const promptLabel = stage.hasPrompt
    ? `PROMPT → ${name}${stage.prompt.state.pinned ? " (PIN)" : ""}`
    : undefined;
  const warning = stage.prompt.state.pinned || !stage.prompt.bound;
  const targetLabel = attention.target?.owner.sessionLabel;
  const hasTarget = attention.target !== null;
  // Do not fan streaming stage/controller changes into the status line:
  // only changes to these visible readings need to invalidate its memo.
  const stageReading = useMemo(
    () => ({
      layoutLabel,
      prompt: promptLabel ? { label: promptLabel, warning } : undefined,
      attention: {
        count: attention.count,
        targetLabel,
        onAnswer: hasTarget && openLeader ? () => openLeader("group:a") : undefined,
      },
    }),
    [layoutLabel, promptLabel, warning, attention.count, targetLabel, hasTarget, openLeader],
  );
  if (!visible) return null;
  return (
    <Box
      data-cockpit-status
      sx={{
        flexShrink: 0,
        minWidth: 0,
        position: "relative",
        zIndex: (theme) => desktopStatusLineZIndex(theme.zIndex.snackbar),
      }}
    >
      <DesktopStatusLine
        sessionId={prompt?.id ?? stage.root?.id}
        status={prompt?.status ?? stage.root?.status}
        documentMode={stage.standalone}
        stageReading={stageReading}
      />
    </Box>
  );
}
