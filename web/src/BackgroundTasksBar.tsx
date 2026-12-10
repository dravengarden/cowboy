import { Box, ButtonBase } from "@mui/material";
import { ExpandLess, ExpandMore, ListAltOutlined } from "@mui/icons-material";
import { persisted, useStore } from "@cowboy/state-store";
import {
  useContext,
  useMemo,
  useState,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  backgroundWorkItems,
  backgroundCounts,
  workNeedsClock,
  isTerminalWork,
  workDockTime,
  type BackgroundWorkItem,
} from "./backgroundWorkModel";
import type { RenderItem } from "./derive";
import type { TaskSummary } from "./backgroundTaskSummaries";
import { acknowledgeTask, useAcknowledgements } from "./backgroundTaskSummaries";
import {
  BackgroundWorkCountsContext,
  BackgroundWorkVisibleContext,
  BackgroundWorkVisibilityReporter,
} from "./backgroundWorkNavigation";
import { BackgroundDockList } from "./BackgroundDockList";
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
  const entry = JSON.stringify([sessionId, item.key, String(item.finishedAtMs)]);
  if (!seenWork.get().includes(entry)) seenWork.set([...seenWork.get(), entry].slice(-500));
}

function useBackgroundWorkProjection(
  sessionId: string,
  tasks: readonly TaskSummary[],
  now?: number,
  keepHistory = false,
) {
  const time = now ?? Date.now();
  const acknowledged = useAcknowledgements(sessionId);
  const seen = useStore(seenWork);
  const seenKeys = useMemo(() => new Set(seen), [seen]);
  const items = backgroundWorkItems(
    tasks,
    time,
    (key, marker) =>
      acknowledged(key, marker) || seenKeys.has(JSON.stringify([sessionId, key, marker])),
    keepHistory,
  );
  usePresentationClock(now === undefined && items.some(workNeedsClock));
  return { items, time };
}

/** Scope the visibility handshake to this Transcript/reader, not the session
 * globally: another tiled pane may show the same session at a different scroll position. */
export function BackgroundWorkOverlay({
  sessionId,
  tasks,
  activity,
  children,
  now,
}: {
  sessionId: string;
  tasks: readonly TaskSummary[];
  activity: number;
  children: ReactNode;
  now?: number | undefined;
}) {
  const { items } = useBackgroundWorkProjection(sessionId, tasks, now, activity > 0);
  const { attention, running, failed, queued, interrupted, done } = backgroundCounts(
    items,
    activity,
  );
  const counts = useMemo(
    () => ({ attention, running, failed, queued, interrupted, done }),
    [attention, running, failed, queued, interrupted, done],
  );
  const [visible, setVisible] = useState(false);
  return (
    <BackgroundWorkCountsContext.Provider value={counts}>
      <BackgroundWorkVisibilityReporter.Provider value={setVisible}>
        <BackgroundWorkVisibleContext.Provider value={visible}>
          {children}
        </BackgroundWorkVisibleContext.Provider>
      </BackgroundWorkVisibilityReporter.Provider>
    </BackgroundWorkCountsContext.Provider>
  );
}

function useDockVisible(ref: RefObject<HTMLDivElement | null>, expanded: boolean): boolean {
  const report = useContext(BackgroundWorkVisibilityReporter);
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    const update = (value: boolean) => {
      setVisible(value);
      report?.(value);
    };
    if (!node || !expanded) {
      update(false);
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      update(true);
      return () => report?.(false);
    }
    const observer = new IntersectionObserver(([entry]) =>
      update(Boolean(entry?.isIntersecting && entry.intersectionRatio > 0)),
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      report?.(false);
    };
  }, [ref, expanded, report]);
  return expanded && visible;
}

interface BarProps {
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
}: BarProps): React.JSX.Element | null {
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const { items, time } = useBackgroundWorkProjection(
    sessionId,
    tasks,
    now,
    backgroundActivity > 0 || hasInputs,
  );
  const folded = useStore(foldPreference) === true;
  const visible = items.length > 0 || backgroundActivity > 0 || hasInputs;
  const localRef = useRef<HTMLDivElement>(null);
  const ref = containerRef ?? localRef;
  const expandedVisible = useDockVisible(ref, visible && !folded);
  const tasksByKey = useMemo(() => new Map(tasks.map((task) => [task.key, task])), [tasks]);
  const marker = (
    <Box
      component="span"
      hidden
      data-background-tasks-available={tasks.length > 0 ? "true" : "false"}
      data-background-tasks-session={sessionId}
    />
  );
  if (!visible) return tasks.length ? marker : null;
  const openAll = (event?: React.MouseEvent<HTMLElement>): void => {
    openBackgroundTask(sessionId, null, "bar", event?.currentTarget);
  };
  const openItem = (item: BackgroundWorkItem, event: React.MouseEvent<HTMLElement>) => {
    const task = tasksByKey.get(item.key);
    if (task) acknowledgeTask(sessionId, task);
    markWorkSeen(sessionId, item);
    if (item.open.kind === "session") onSelectSession(item.open.id);
    else openBackgroundTask(sessionId, item.key, "bar", event.currentTarget);
  };
  return (
    <Box
      ref={ref}
      data-background-work-dock
      data-background-tasks-bar={sessionId}
      data-background-folded={folded ? "true" : "false"}
      sx={{ borderTop: 1, borderColor: "divider", minWidth: 0 }}
    >
      {marker}
      <DockHeader
        items={items}
        desktop={desktop}
        folded={folded}
        backgroundActivity={backgroundActivity}
        openAll={openAll}
        now={time}
      />
      {!folded && items.length > 0 && (
        <BackgroundDockList
          sessionId={sessionId}
          items={items}
          tasks={tasksByKey}
          transcriptItems={transcriptItems}
          desktop={desktop}
          visible={expandedVisible}
          now={time}
          peekKey={peekKey}
          onOpen={openItem}
          onOpenAll={openAll}
          onTogglePeek={(item) => {
            markWorkSeen(
              sessionId,
              items.find((candidate) => candidate.key === peekKey),
            );
            setPeekKey((key) => (key === item.key ? null : item.key));
          }}
          renderInputs={renderInputs}
        />
      )}
      {/* Pending delegated-input controls are never inside the horizontal
          rail, nor hidden by folding or the recent-history grouping. */}
      {renderRemainingInputs?.(folded || !desktop ? [] : items)}
    </Box>
  );
}

const WORK_COUNTS = [
  { status: "needs_you", glyph: "!", tone: "warning", label: "needs you" },
  { status: "running", glyph: "◌", tone: "accent", label: "running" },
  { status: "failed", glyph: "✕", tone: "error", label: "failed" },
  { status: "queued", glyph: "◷", tone: "neutral", label: "queued" },
  { status: "interrupted", glyph: "Ⅱ", tone: "warning", label: "interrupted" },
  { status: "done", glyph: "✓", tone: "neutral", label: "done" },
] as const;

function DockHeader({
  items,
  desktop,
  folded,
  backgroundActivity,
  openAll,
  now,
}: {
  items: readonly BackgroundWorkItem[];
  desktop: boolean;
  folded: boolean;
  backgroundActivity: number;
  openAll: (event?: React.MouseEvent<HTMLElement>) => void;
  now: number;
}): React.JSX.Element {
  const metrics = WORK_COUNTS.map((count) => ({
    ...count,
    count: items.filter((item) => item.status === count.status).length,
  })).filter((count) => count.count);
  const longest = items
    .filter((item) => item.status === "running" && item.startedAtMs !== undefined)
    .reduce<BackgroundWorkItem | undefined>(
      (oldest, item) => (!oldest || item.startedAtMs! < oldest.startedAtMs! ? item : oldest),
      undefined,
    );
  const badges = (
    <Box
      sx={{
        display: "flex",
        gap: uiSize(3),
        minWidth: 0,
        overflowX: "auto",
        scrollbarWidth: "none",
        "&::-webkit-scrollbar": { display: "none" },
      }}
    >
      {metrics.map((metric) => (
        <MicroBadge
          key={metric.status}
          id={metric.status}
          label={`${metric.count} ${metric.label}`}
          count={metric.count}
          tone={metric.tone}
          icon={
            metric.status === "running" ? (
              <LoadingMark size={9.5} tone="accent" label="Background tasks active" />
            ) : (
              metric.glyph
            )
          }
          tooltip={false}
        />
      ))}
      {backgroundActivity > 0 && items.every(isTerminalWork) && (
        <MicroBadge
          id="activity"
          label="Unlisted background activity"
          tone="accent"
          icon={<LoadingMark size={9.5} tone="accent" label="Background tasks active" />}
          count={backgroundActivity}
          tooltip={false}
        />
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
      <Text
        role="overline"
        truncate
        tone="muted"
        sx={{
          flexShrink: 0,
          [`@container (max-width: ${(desktop ? 250 : 190) / UI_DEFAULT_ROOT_PX}rem)`]: {
            display: "none",
          },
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
              primary={items.length || backgroundActivity}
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
      {desktop && longest && (
        <Text
          role="micro"
          tabular
          tone="muted"
          sx={{
            whiteSpace: "nowrap",
            flexShrink: 0,
            [`@container (max-width: ${560 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "none" },
          }}
        >
          Longest {workDockTime(longest, now)}
        </Text>
      )}
      <Box sx={{ flex: 1, minWidth: 0 }} />
      <DockHeaderActions
        desktop={desktop}
        folded={folded}
        empty={items.length === 0}
        openAll={openAll}
      />
    </Box>
  );
}

function DockHeaderActions({
  desktop,
  folded,
  empty,
  openAll,
}: {
  desktop: boolean;
  folded: boolean;
  empty: boolean;
  openAll: (event?: React.MouseEvent<HTMLElement>) => void;
}) {
  const foldLabel = folded ? "Expand background work" : "Fold background work";
  const icon = folded ? <ExpandMore /> : <ExpandLess />;
  const toggle = () => foldPreference.set(!folded);
  return desktop ? (
    <>
      <ChromeAction label={foldLabel} icon={icon} disabled={empty} onClick={toggle} />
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
        aria-label={foldLabel}
        disabled={empty}
        onClick={toggle}
      >
        {icon}
      </ButtonBase>
      <ButtonBase
        data-background-tasks-open
        sx={{ minHeight: 44, minWidth: 44, px: 1, flexShrink: 0 }}
        onClick={openAll}
      >
        <Text role="micro" sx={{ whiteSpace: "nowrap" }}>
          Open all
        </Text>
      </ButtonBase>
    </>
  );
}
