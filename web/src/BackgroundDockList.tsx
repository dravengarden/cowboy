import { ListAltOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { type MouseEvent, type ReactNode, useMemo } from "react";
import { BackgroundDockTask } from "./BackgroundDockTask";
import { BackgroundCommandGroup } from "./BackgroundCommandGroup";
import { desktopDockListSx, mobileDockListSx } from "./backgroundDockLayout";
import { callConversationId } from "./managedCalls";
import { dispatchLocateTask } from "./tasks/taskEvents";
import { openDelegatedTask } from "./delegation/useDelegatedInputs";
import type { TaskSummary } from "./backgroundTaskSummaries";
import {
  backgroundDockEntries,
  createToolOriginLookup,
  type BackgroundWorkItem,
  type EarlierWorkGroup,
  isTerminalWork,
  workFinishedAge,
  toolCommand,
} from "./backgroundWorkModel";
import type { RenderItem } from "./derive";
import { useBackgroundDockParentFacts } from "./useBackgroundDockActivity";
import { Text } from "./ui/primitives/layout";
import { MicroBadge } from "./ui/primitives/MicroBadge";
import { UI_BORDER, UI_ICON, UI_RADIUS, uiSize } from "./ui/tokens/designTokens";

interface DockListProps {
  sessionId: string;
  items: readonly BackgroundWorkItem[];
  tasks: ReadonlyMap<string, TaskSummary>;
  transcriptItems: readonly RenderItem[];
  desktop: boolean;
  visible: boolean;
  now: number;
  peekKey: string | null;
  historyExpanded: boolean;
  commandsExpanded: boolean;
  onOpen: (item: BackgroundWorkItem, event: MouseEvent<HTMLElement>) => void;
  onTogglePeek: (item: BackgroundWorkItem) => void;
  onCollapseCommands: () => void;
  onOpenAll: (event?: MouseEvent<HTMLElement>) => void;
  renderInputs?: ((item: BackgroundWorkItem) => ReactNode) | undefined;
}

export function BackgroundDockList(props: DockListProps) {
  const { items, desktop, now, onOpenAll } = props;
  const parent = useBackgroundDockParentFacts(props.sessionId);
  const originFor = useMemo(
    () => createToolOriginLookup(props.transcriptItems),
    [props.transcriptItems],
  );
  const { entries, mobileEarlier, commands } = backgroundDockEntries(items, now, desktop);
  const firstWatch = new Map<string, string>();
  for (const item of items) {
    if (item.open.kind === "session" && !firstWatch.has(item.open.id))
      firstWatch.set(item.open.id, item.key);
  }
  const row = (item: BackgroundWorkItem) => {
    const task = props.tasks.get(item.key);
    if (!task) return null;
    return (
      <Box
        key={item.key}
        data-background-dock-item
        data-background-dock-tile={desktop && isTerminalWork(item) ? "" : undefined}
        data-expanded={props.peekKey === item.key}
        sx={{ minWidth: 0 }}
      >
        <BackgroundDockTask
          sessionId={props.sessionId}
          parent={parent}
          item={item}
          task={task}
          desktop={desktop}
          now={now}
          visible={props.visible}
          expanded={props.peekKey === item.key}
          origin={item.toolOnly ? originFor(task) : undefined}
          onOpen={(event) => props.onOpen(item, event)}
          onTogglePeek={() => props.onTogglePeek(item)}
        />
        {desktop && task.call && callConversationId(task.call) && (
          <button
            hidden
            data-background-dock-verb="conversation"
            onClick={() => {
              if (task.call) openDelegatedTask(callConversationId(task.call));
            }}
          />
        )}
        {desktop && task.anchorSeq !== null && (
          <button
            hidden
            data-background-dock-verb="locate"
            onClick={() => dispatchLocateTask(props.sessionId, task.key)}
          />
        )}
        {desktop &&
          item.open.kind === "session" &&
          firstWatch.get(item.open.id) === item.key &&
          props.renderInputs?.(item)}
      </Box>
    );
  };
  const active = entries.filter((entry) => entry.kind === "row" && !isTerminalWork(entry.item));
  const finished = entries.flatMap((entry) =>
    entry.kind === "row"
      ? isTerminalWork(entry.item)
        ? [entry.item]
        : []
      : props.historyExpanded
        ? entry.group.items
        : [],
  );
  return (
    <Box
      data-background-dock-rows={desktop ? "table" : "rail"}
      sx={desktop ? desktopDockListSx : mobileDockListSx}
    >
      {desktop ? (
        <>
          {active.map((entry) => entry.kind === "row" && row(entry.item))}
          <Box data-background-dock-tiles>{finished.map(row)}</Box>
        </>
      ) : (
        entries.map((entry) => entry.kind === "row" && row(entry.item))
      )}
      {mobileEarlier.length > 0 && (
        <MobileHistoryCard groups={mobileEarlier} now={now} onOpen={onOpenAll} />
      )}
      {desktop && props.commandsExpanded && commands.map(row)}
      {!desktop && commands.length > 0 && (
        <BackgroundCommandGroup
          sessionId={props.sessionId}
          commands={commands.map((item) => {
            const task = props.tasks.get(item.key);
            return task ? { ...item, command: toolCommand(task, originFor(task)) } : item;
          })}
          now={now}
          desktop={desktop}
          visible={props.visible}
          tasks={props.tasks}
          originFor={originFor}
          row={row}
          onOpenAll={onOpenAll}
          onCollapse={props.onCollapseCommands}
        />
      )}
    </Box>
  );
}

function HistoryBadge({ group }: { group: EarlierWorkGroup }) {
  const failed = group.status === "failed";
  return (
    <MicroBadge
      id={group.status}
      tone={failed ? "error" : "success"}
      icon={failed ? "✕" : "✓"}
      count={group.count}
      label={`${group.count} ${failed ? "failed" : "done"}`}
      tooltip={false}
    />
  );
}

function MobileHistoryCard({
  groups,
  now,
  onOpen,
}: {
  groups: readonly EarlierWorkGroup[];
  now: number;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
}) {
  const latest = Math.max(0, ...groups.map((group) => group.latestAt ?? 0));
  return (
    <ButtonBase
      data-background-dock-summary="mobile"
      onClick={onOpen}
      aria-label={`Open earlier work, ${groups.map((g) => g.count + " " + g.status).join(", ")}`}
      sx={{
        minHeight: 44,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: uiSize(2),
        px: uiSize(6),
        py: uiSize(4),
        border: UI_BORDER.subtle,
        borderRadius: `${UI_RADIUS.control}px`,
        bgcolor: "background.paper",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4) }}>
        {groups.map((group) => (
          <HistoryBadge key={group.status} group={group} />
        ))}
        <Text role="body">Earlier work</Text>
      </Box>
      <Text role="micro" tone="muted">
        {latest ? `Latest ${workFinishedAge(latest, now)}` : "Previous attempts"}
      </Text>
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4) }}>
        <ListAltOutlined sx={{ fontSize: UI_ICON.sm }} />
        <Text role="micro">Open all</Text>
      </Box>
    </ButtonBase>
  );
}
