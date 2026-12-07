import { Box, Stack } from "@mui/material";
import { NotificationsActiveOutlined } from "@mui/icons-material";
import { useDesktopAttentionSummary } from "../attention";
import { DesktopStatusLine } from "../DesktopStatusLine";
import { ChromeAction, StatusSegment, UI_ICON, uiSize, useUiTokens } from "../../ui";
import { useDesktopLeaderOptional } from "../commands/leaderContext";
import { useDesktopStage } from "./stageContext";

export function DesktopStageStatus() {
  const stage = useDesktopStage();
  const attention = useDesktopAttentionSummary();
  const leader = useDesktopLeaderOptional();
  const tokens = useUiTokens();
  if (!stage.state.chrome.statusLine) return null;
  const target = stage.prompt.state.target;
  const prompt = stage.prompt.bound ? stage.sessions.get(stage.prompt.bound.sessionId) : undefined;
  const name =
    target?.sessionId === stage.root?.id
      ? "MAIN"
      : (stage.sessions.get(target?.sessionId ?? "")?.title.toUpperCase() ?? "UNAVAILABLE");
  return (
    <Stack
      direction="row"
      data-cockpit-status
      alignItems="center"
      sx={{
        flexShrink: 0,
        minWidth: 0,
        height: uiSize(29),
        bgcolor: tokens.surface.subtle,
        borderTop: `1px solid ${tokens.border.subtle}`,
        overflow: "hidden",
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        gap={uiSize(3)}
        sx={{ minWidth: 0, flex: "0 1 auto", overflowX: "auto", overflowY: "hidden" }}
      >
        {stage.standalone ? (
          <StatusSegment label="STANDALONE" />
        ) : stage.root ? (
          <StatusSegment
            label={
              stage.state.zoomedPaneId
                ? `ZOOM:${stage.state.zoomedPaneId}`
                : `GRID:${stage.state.preset}`
            }
          />
        ) : null}
        {stage.hasPrompt && (
          <StatusSegment
            label={`PROMPT → ${name}${stage.prompt.state.pinned ? " (PIN)" : ""}`}
            tone={stage.prompt.state.pinned || !stage.prompt.bound ? "warning" : "info"}
          />
        )}
        {attention.count > 0 &&
          (attention.target ? (
            <ChromeAction
              icon={<NotificationsActiveOutlined sx={{ fontSize: UI_ICON.sm }} />}
              label={`Answer ${attention.target.owner.sessionLabel}`}
              text={String(attention.count)}
              shortcut="␣A"
              onClick={() => leader?.open("group:a")}
            />
          ) : (
            <StatusSegment
              icon={<NotificationsActiveOutlined sx={{ fontSize: UI_ICON.sm }} />}
              label={`${attention.count} waiting`}
              tone="warning"
            />
          ))}
      </Stack>
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          "& [data-desktop-status-line] [data-ui-chrome-bar='bottom']": { borderTop: 0 },
        }}
      >
        <DesktopStatusLine
          sessionId={prompt?.id ?? stage.root?.id}
          status={prompt?.status ?? stage.root?.status}
          documentMode={stage.standalone}
        />
      </Box>
    </Stack>
  );
}
