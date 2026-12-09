import { Box, ButtonBase } from "@mui/material";
import { ExpandLess, ExpandMore, ListAltOutlined } from "@mui/icons-material";
import { persisted, useStore } from "@cowboy/state-store";
import { useState, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import {
  backgroundWorkItems,
  backgroundCounts,
  outputTail,
  toolOrigin,
  toolCommand,
  workNeedsClock,
  type BackgroundWorkItem,
} from "./backgroundWorkModel";
import type { RenderItem } from "./derive";
import type { TaskSummary } from "./backgroundTaskSummaries";
import { acknowledgeTask, useAcknowledgements } from "./backgroundTaskSummaries";
import { BackgroundWorkCountsContext } from "./backgroundWorkNavigation";
import { Sheet } from "./Sheet";
import { BackgroundToolDetails, useBackgroundToolOutput } from "./BackgroundToolDetails";
import { useSessionById, useSessionModelOption } from "./useSessionMetaStore";
import { BackgroundWorkRow } from "./BackgroundWorkRow";
import { openBackgroundTask } from "./backgroundTaskInspectorState";
import { openDelegatedTask } from "./delegation/useDelegatedInputs";
import { HintTooltip } from "./HintTooltip";
import { usePresentationClock } from "./tasks/presentationClock";
import { Text } from "./ui/primitives/layout";
import { MicroBadge } from "./ui/primitives/MicroBadge";
import { LoadingMark } from "./ui/primitives/StatusBadge";
import { ChromeAction } from "./ui/workbench/ChromeAction";
import { MetricTooltipWidget } from "./ui/tooltip/TooltipWidgets";
import { uiSize, UI_DEFAULT_ROOT_PX } from "./ui/tokens/designTokens";

const foldPreference = persisted<boolean | null>("cowboy:background-work:folded", null, {
  serialize: JSON.stringify,
  deserialize: (raw) => (raw === "true" ? true : raw === "false" ? false : null),
});
const seenWork = persisted<string[]>("cowboy:background-work:seen", [], {
  serialize: JSON.stringify,
  deserialize: (raw) => {
    try {
      const list: unknown = JSON.parse(raw);
      return Array.isArray(list)
        ? list.filter((entry): entry is string => typeof entry === "string")
        : [];
    } catch {
      return [];
    }
  },
});

function markWorkSeen(sessionId: string, item: BackgroundWorkItem | undefined): void {
  if (item?.finishedAtMs === undefined) return;
  seenWork.set([...seenWork.get(), JSON.stringify([sessionId, item.key, String(item.finishedAtMs)])].slice(-500));
}

function useBackgroundWorkCounts(sessionId: string, tasks: readonly TaskSummary[], activity: number) {
  const acknowledged = useAcknowledgements(sessionId);
  const seen = useStore(seenWork);
  return backgroundCounts(backgroundWorkItems(tasks, Date.now(), (key, marker) =>
    acknowledged(key, marker) || seen.includes(JSON.stringify([sessionId, key, marker]))), activity);
}

export function BackgroundWorkOverlay({sessionId, tasks, activity, children}: {
  sessionId: string; tasks: readonly TaskSummary[]; activity: number; children: ReactNode;
}) {
  const counts = useBackgroundWorkCounts(sessionId, tasks, activity);
  return <BackgroundWorkCountsContext.Provider value={counts}>{children}</BackgroundWorkCountsContext.Provider>;
}

export function BackgroundTasksBarView({
  sessionId,
  desktop,
  tasks,
  transcriptItems = [],
  backgroundActivity = 0,
  now,
  onSelectSession = openDelegatedTask,
  renderInputs,
  renderRemainingInputs,
  hasInputs = false,
  containerRef,
}: {
  sessionId: string;
  desktop: boolean;
  tasks: readonly TaskSummary[];
  transcriptItems?: readonly RenderItem[];
  backgroundActivity?: number;
  now?: number;
  onSelectSession?: (id: string) => void;
  renderInputs?: (item: BackgroundWorkItem) => ReactNode;
  renderRemainingInputs?: (shown: readonly BackgroundWorkItem[]) => ReactNode;
  hasInputs?: boolean;
  containerRef?: RefObject<HTMLDivElement | null>;
}): React.JSX.Element | null {
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const clock = usePresentationClock(
    now === undefined && tasks.some((task) => workNeedsClock(task, Date.now())),
  );
  const acknowledged = useAcknowledgements(sessionId);
  const seen = useStore(seenWork);
  const items = backgroundWorkItems(
    tasks,
    now ?? (clock || Date.now()),
    (key, marker) =>
      acknowledged(key, marker) || seen.includes(JSON.stringify([sessionId, key, marker])),
  );
  const preference = useStore(foldPreference);
  const needsYou = items.some((item) => item.status === "needs_you");
  const folded = preference ?? (!needsYou && items.length > 3);
  const shown = folded ? [] : items.slice(0, 5);
  const visible = items.length > 0 || backgroundActivity > 0 || hasInputs;
  const marker = (
    <Box
      component="span"
      hidden
      data-background-tasks-available={tasks.length > 0 ? "true" : "false"}
      data-background-tasks-session={sessionId}
    />
  );
  if (!visible) return tasks.length ? marker : null;
  const time = now ?? (clock || Date.now());
  const openAll = (event?: React.MouseEvent<HTMLElement>): void => {
    openBackgroundTask(sessionId, null, "bar", event?.currentTarget);
  };
  return (
    <Box
      ref={containerRef}
      data-background-work-dock
      data-background-tasks-bar={sessionId}
      sx={{ borderTop: 1, borderColor: "divider", minWidth: 0 }}
    >
      {marker}
      <DockHeader
        items={items}
        desktop={desktop}
        folded={folded}
        backgroundActivity={backgroundActivity}
        openAll={openAll}
      />
      {shown.map((item) => (
        <Box data-ui-row key={item.key}>
          {item.toolOnly ? (
            <DockToolRow sessionId={sessionId} task={tasks.find(task => task.key === item.key)!} item={item} desktop={desktop} now={time} transcriptItems={transcriptItems}
              expanded={peekKey === item.key} onToggle={() => { markWorkSeen(sessionId, items.find(candidate => candidate.key === peekKey)); setPeekKey(key => key === item.key ? null : item.key); }} />
          ) : <BackgroundWorkRow
            item={item}
            desktop={desktop}
            now={time}
            onOpen={(event) => {
              const task = tasks.find((candidate) => candidate.key === item.key);
              if (task) acknowledgeTask(sessionId, task);
              markWorkSeen(sessionId, item);
              if (item.open.kind === "session") onSelectSession(item.open.id);
              else openBackgroundTask(sessionId, item.key, "bar", event.currentTarget);
            }}
          />}
          {item.open.kind === "session" &&
          shown.find(
            (candidate) =>
              candidate.open.kind === "session" &&
              candidate.open.id === (item.open.kind === "session" ? item.open.id : ""),
          )?.key === item.key
            ? renderInputs?.(item)
            : null}
        </Box>
      ))}
      {!folded && items.length > 5 && (
        <ButtonBase sx={{ width: "100%", minHeight: desktop ? uiSize(32) : 44 }} onClick={openAll}>
          +{items.length - 5} more
        </ButtonBase>
      )}
      {renderRemainingInputs?.(shown)}
    </Box>
  );
}

function DockToolRow({ sessionId, task, item, desktop, now, expanded, onToggle, transcriptItems }: {
  sessionId: string; task: TaskSummary; item: BackgroundWorkItem; desktop: boolean; now: number; expanded: boolean; onToggle: () => void; transcriptItems: readonly RenderItem[];
}) {
  const session = useSessionById(sessionId);
  const model = useSessionModelOption(sessionId);
  const output = useBackgroundToolOutput(sessionId, task);
  const origin = toolOrigin(task, transcriptItems);
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (desktop && expanded) rowRef.current?.scrollIntoView({block: "nearest"});
  }, [desktop, expanded]);
  return <Box ref={rowRef}>
    <BackgroundWorkRow item={{ ...item, command: toolCommand(task, origin), provider: session?.provider, model, route: item.route === session?.machine_id ? undefined : item.route }}
      desktop={desktop} now={now} expanded={expanded} onOpen={onToggle}
      reserveOutput={task.unified?.output_capability === "stream_offset" && item.status === "running"}
      lastLine={outputTail(output.text, 1)} />
    {expanded && (desktop ? <BackgroundToolDetails sessionId={sessionId} task={task} origin={origin} output={output} peek /> :
      <Sheet open onClose={onToggle} title={item.title} forceSheet portal detent maxHeight="min(70dvh, 520px)">
        <BackgroundToolDetails sessionId={sessionId} task={task} origin={origin} output={output} peek onOpenInspector={onToggle} onQuoted={onToggle} />
      </Sheet>)}
  </Box>;
}

const WORK_COUNTS = [
  { status: "running", glyph: "◌", tone: "accent", label: "running" },
  { status: "needs_you", glyph: "!", tone: "warning", label: "needs you" },
  { status: "failed", glyph: "✕", tone: "error", label: "failed" },
  { status: "done", glyph: "+", tone: "neutral", label: "recently done" },
  { status: "queued", glyph: "◷", tone: "neutral", label: "queued" },
  { status: "interrupted", glyph: "Ⅱ", tone: "warning", label: "interrupted" },
] as const;

function DockHeader({
  items,
  desktop,
  folded,
  backgroundActivity,
  openAll,
}: {
  items: readonly BackgroundWorkItem[];
  desktop: boolean;
  folded: boolean;
  backgroundActivity: number;
  openAll: (event?: React.MouseEvent<HTMLElement>) => void;
}): React.JSX.Element {
  const metrics = WORK_COUNTS.map((count) => ({
    ...count,
    count: items.filter((item) => item.status === count.status).length,
  })).filter((count) => count.count);
  const unlisted = backgroundActivity > 0 && items.length === 0;
  const badges = (
    <Box
      sx={{
        display: "flex",
        gap: uiSize(3),
        overflow: "hidden",
        minWidth: 0,
        flexShrink: desktop ? 1 : 0,
      }}
    >
      {metrics.slice(0, 5).map((metric) => (
        <MicroBadge
          key={metric.status}
          id={metric.status}
          label={`${metric.count} ${metric.label}`}
          count={metric.count}
          tone={metric.tone}
          icon={metric.glyph}
          tooltip={false}
        />
      ))}
      {backgroundActivity > 0 && items.length === 0 && (
        <MicroBadge id="activity" label="Unlisted background activity" icon="+" tooltip={false} />
      )}
    </Box>
  );
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(4),
        minHeight: desktop ? uiSize(24) : 44,
        containerType: "inline-size",
        px: desktop ? uiSize(2) : 0,
        overflow: "hidden",
      }}
    >
      {(items.some((item) => item.status === "running") || unlisted) && (
        <LoadingMark size={12} tone="accent" label="Background tasks active" />
      )}
      <Text
        role="overline"
        truncate
        tone="muted"
        sx={{
          flexShrink: 2,
          ...(desktop && {
            [`@container (max-width: ${220 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "none" },
          }),
        }}
      >
        BACKGROUND
      </Text>
      {desktop ? (
        <HintTooltip
          title=""
          density="card"
          tooltipGroup="toolbar"
          widget={
            <MetricTooltipWidget
              title="Background work"
              primary={items.length}
              primaryLabel="tasks"
              rows={metrics.map((metric) => ({ label: metric.label, value: metric.count }))}
            />
          }
        >
          {badges}
        </HintTooltip>
      ) : (
        badges
      )}
      <Box sx={{ flex: 1, minWidth: 0 }} />
      {desktop ? (
        <>
          <ChromeAction
            label={folded ? "Expand background work" : "Fold background work"}
            icon={folded ? <ExpandMore /> : <ExpandLess />}
            disabled={items.length === 0}
            onClick={() => foldPreference.set(!folded)}
          />
          <Box data-background-tasks-open sx={{ flexShrink: 0 }}>
            <ChromeAction
              label="Open all background work"
              text={
                <Box
                  component="span"
                  sx={{
                    whiteSpace: "nowrap",
                    [`@container (max-width: ${300 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "none" },
                  }}
                >
                  Open all
                </Box>
              }
              icon={<ListAltOutlined />}
              onClick={() => openAll()}
            />
          </Box>
        </>
      ) : (
        <>
          <ButtonBase
            sx={{ minHeight: 44, minWidth: 44 }}
            aria-label={folded ? "Expand background work" : "Fold background work"}
            onClick={() => foldPreference.set(!folded)}
          >
            {folded ? <ExpandMore /> : <ExpandLess />}
          </ButtonBase>
          <ButtonBase
            data-background-tasks-open
            sx={{ minHeight: 44, minWidth: 44, px: 1, flexShrink: 0, whiteSpace: "nowrap" }}
            onClick={openAll}
          >
            <Text role="micro">Open all</Text>
          </ButtonBase>
        </>
      )}
    </Box>
  );
}
