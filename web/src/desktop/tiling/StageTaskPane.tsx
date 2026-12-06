import { Box, Stack } from "@mui/material";
import { Text, uiSize } from "../../ui";
import { DesktopTasksView } from "../../tasks/DesktopTasksView";
import { TaskResultReader } from "../../tasks/TaskResultReader";
import { DesktopCallCleanup } from "../attention";
import type { PaneSlotId } from "../stage/tilingStore";
import { useAgentsGroup } from "./agentsContext";
import { useBackgroundTasks, useStageTaskReader } from "./useStageSurfaces";
import type { BackgroundTasks } from "../../useBackgroundTasks";

function TaskPaneBody({
  parent,
  taskKey,
  paneId,
  background,
}: {
  parent: string;
  taskKey: string;
  paneId: PaneSlotId;
  background: BackgroundTasks;
}) {
  const reader = useStageTaskReader(parent, taskKey, background, paneId);
  return (
    <Box
      data-desktop-region="tasks.reader"
      data-desktop-focus-default
      tabIndex={-1}
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {reader ? (
        <TaskResultReader
          key={reader.task.key}
          sessionId={parent}
          task={reader.task}
          background={background}
          subagentTranscript={reader.transcript}
          desktop
          onAnswerApproval={reader.onAnswer}
          onLocate={reader.task.anchorSeq !== null ? reader.onLocate : undefined}
          onOpenOriginTool={reader.onOpenOrigin}
          onOpenChildSession={reader.onOpenChild}
          onQuoteRequest={reader.onQuote}
        />
      ) : (
        <Text tone="muted">This task is no longer in the current list.</Text>
      )}
    </Box>
  );
}

function TaskPane({
  parent,
  taskKey,
  paneId,
  background,
}: {
  parent: string;
  taskKey: string;
  paneId: PaneSlotId;
  background: BackgroundTasks;
}) {
  return (
    <Stack sx={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}>
      <Box sx={{ px: uiSize(8), py: uiSize(4), flexShrink: 0 }}>
        <DesktopCallCleanup
          parent={parent}
          calls={background.calls}
          onChange={background.refreshCalls}
        />
      </Box>
      {taskKey === "all" ? (
        <DesktopTasksView sessionId={parent} active providedBackground={background} />
      ) : (
        <TaskPaneBody parent={parent} taskKey={taskKey} paneId={paneId} background={background} />
      )}
    </Stack>
  );
}

function ChildTaskPane(props: { parent: string; taskKey: string; paneId: PaneSlotId }) {
  const background = useBackgroundTasks(props.parent);
  return <TaskPane {...props} background={background} />;
}

export function StageTaskPane(props: { parent: string; taskKey: string; paneId: PaneSlotId }) {
  const agents = useAgentsGroup();
  return agents.parentId === props.parent ? (
    <TaskPane {...props} background={agents.background} />
  ) : (
    <ChildTaskPane {...props} />
  );
}
