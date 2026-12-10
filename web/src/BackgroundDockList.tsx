import { ExpandLess, ExpandMore, ListAltOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { type MouseEvent, type ReactNode, useState, useMemo } from "react";
import { BackgroundDockTask } from "./BackgroundDockTask";
import { BackgroundCommandGroup } from "./BackgroundCommandGroup";
import { desktopDockListSx, mobileDockListSx } from "./backgroundDockLayout";
import type { TaskSummary } from "./backgroundTaskSummaries";
import {
  backgroundDockEntries,
  createToolOriginLookup,
  type BackgroundWorkItem,
  type EarlierWorkGroup,
  type WorkStatus,
  workFinishedAge,
  toolCommand,
} from "./backgroundWorkModel";
import type { RenderItem } from "./derive";
import { useBackgroundDockParentFacts } from "./useBackgroundDockActivity";
import { Text } from "./ui/primitives/layout";
import { MicroBadge } from "./ui/primitives/MicroBadge";
import { uiFocusItemSx } from "./ui/primitives/focusStyles";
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
  onOpen: (item: BackgroundWorkItem, event: MouseEvent<HTMLElement>) => void;
  onTogglePeek: (item: BackgroundWorkItem) => void;
  onCollapseCommands: () => void;
  onOpenAll: (event?: MouseEvent<HTMLElement>) => void;
  renderInputs?: ((item: BackgroundWorkItem) => ReactNode) | undefined;
}

export function BackgroundDockList(props: DockListProps) {
  const { items, desktop, now, onOpenAll } = props;
  const [expandedHistory, setExpandedHistory] = useState<ReadonlySet<WorkStatus>>(() => new Set());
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
      <Box key={item.key} sx={{ minWidth: 0 }}>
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
        {desktop &&
          item.open.kind === "session" &&
          firstWatch.get(item.open.id) === item.key &&
          props.renderInputs?.(item)}
      </Box>
    );
  };
  return (
    <Box
      data-background-dock-rows={desktop ? "table" : "rail"}
      sx={desktop ? desktopDockListSx : mobileDockListSx}
    >
      {entries.map((entry) =>
        entry.kind === "row" ? (
          row(entry.item)
        ) : (
          <Box key={entry.group.status}>
            <HistoryRow
              group={entry.group}
              now={now}
              expanded={expandedHistory.has(entry.group.status)}
              onToggle={() => {
                setExpandedHistory((previous) => {
                  const next = new Set(previous);
                  if (next.has(entry.group.status)) next.delete(entry.group.status);
                  else next.add(entry.group.status);
                  return next;
                });
              }}
            />
            {expandedHistory.has(entry.group.status) && entry.group.items.map(row)}
          </Box>
        ),
      )}
      {mobileEarlier.length > 0 && (
        <MobileHistoryCard groups={mobileEarlier} now={now} onOpen={onOpenAll} />
      )}
      {commands.length > 0 && (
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

function HistoryRow({
  group,
  now,
  expanded,
  onToggle,
}: {
  group: EarlierWorkGroup;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const label = group.status === "failed" ? "failures" : "successes";
  return (
    <ButtonBase
      data-background-dock-summary={group.status}
      data-desktop-transcript-stop="background"
      aria-expanded={expanded}
      aria-label={`${expanded ? "Collapse" : "Expand"} ${group.count} earlier ${label}`}
      onClick={onToggle}
      sx={{
        width: "100%",
        minWidth: 0,
        height: uiSize(26),
        px: uiSize(4),
        gap: uiSize(6),
        justifyContent: "flex-start",
        borderRadius: `${UI_RADIUS.control}px`,
        "&:focus-visible, &.Mui-focusVisible": uiFocusItemSx(true),
        "&:hover": { bgcolor: "action.hover" },
      }}
    >
      <HistoryBadge group={group} />
      <Text role="micro" truncate tone="secondary" sx={{ flex: 1, textAlign: "left" }}>
        Earlier {label}
        {group.latestAt !== undefined && ` · latest ${workFinishedAge(group.latestAt, now)}`}
      </Text>
      {expanded ? (
        <ExpandLess sx={{ fontSize: UI_ICON.sm }} />
      ) : (
        <ExpandMore sx={{ fontSize: UI_ICON.sm }} />
      )}
    </ButtonBase>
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
