import { Box } from "@mui/material";
import { useMemo } from "react";
import { useDesktopAttentionSummary } from "../attention";
import { DesktopStatusLine } from "../DesktopStatusLine";
import { useDesktopLeaderOptional } from "../commands/leaderContext";
import { useDesktopStage } from "./stageContext";

export function DesktopStageStatus() {
  const stage = useDesktopStage();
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
  if (!stage.state.chrome.statusLine) return null;
  return (
    <Box data-cockpit-status sx={{ flexShrink: 0, minWidth: 0 }}>
      <DesktopStatusLine
        sessionId={prompt?.id ?? stage.root?.id}
        status={prompt?.status ?? stage.root?.status}
        documentMode={stage.standalone}
        stageReading={stageReading}
      />
    </Box>
  );
}
