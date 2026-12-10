import { Box } from "@mui/material";
import { persisted, useStore } from "@cowboy/state-store";
import {
  useContext,
  useEffect,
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
  backgroundDockHasBody,
  backgroundDockEntries,
  workNeedsClock,
  type BackgroundWorkItem,
} from "./backgroundWorkModel";
import type { RenderItem } from "./derive";
import type { TaskSummary } from "./backgroundTaskSummaries";
import { acknowledgeTask, canAcknowledge, useAcknowledgements } from "./backgroundTaskSummaries";
import {
  BackgroundWorkCountsContext,
  BackgroundWorkVisibleContext,
  BackgroundWorkVisibilityReporter,
} from "./backgroundWorkNavigation";
import { BackgroundDockList } from "./BackgroundDockList";
import { DockHeader } from "./BackgroundDockHeader";
import { focusTaskApprovalSurface } from "./tasks/taskEvents";
import { openBackgroundTask } from "./backgroundTaskInspectorState";
import { openDelegatedTask } from "./delegation/useDelegatedInputs";
import { usePresentationClock } from "./tasks/presentationClock";

const foldPreference = persisted<boolean | null>("cowboy:background-work:folded", null, {
  serialize: JSON.stringify,
  deserialize: (raw) => (raw === "true" ? true : raw === "false" ? false : null),
});
const expandedCommands = persisted<string[]>("cowboy:background-work:expanded-commands", [], {
  serialize: JSON.stringify,
  deserialize: (raw) => {
    try {
      const value: unknown = JSON.parse(raw);
      return Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string").slice(-500)
        : [];
    } catch {
      return [];
    }
  },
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
  usePresentationClock(
    now === undefined && items.some((item) => workNeedsClock(item) && !item.finishedAtMs),
  );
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
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const commandsExpanded = useStore(expandedCommands).includes(sessionId);
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const { items, time } = useBackgroundWorkProjection(
    sessionId,
    tasks,
    now,
    backgroundActivity > 0 || hasInputs,
  );
  const groups = backgroundDockEntries(items, time, desktop);
  const older = groups.entries.flatMap((entry) =>
    entry.kind === "earlier" ? entry.group.items : [],
  );
  const hasBody = backgroundDockHasBody(items);
  const folded = useStore(foldPreference) === true;
  const visible = items.length > 0 || backgroundActivity > 0 || hasInputs;
  const localRef = useRef<HTMLDivElement>(null);
  const ref = containerRef ?? localRef;
  const expandedVisible = useDockVisible(ref, visible && (!folded || !hasBody));
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!expandedVisible || now !== undefined) return;
    const timer = setInterval(() => refresh((value) => value + 1), 60_000);
    return () => clearInterval(timer);
  }, [expandedVisible, now]);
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
    if (task?.source === "approval" && focusTaskApprovalSurface(sessionId, task)) return;
    if (task) acknowledgeTask(sessionId, task);
    markWorkSeen(sessionId, item);
    if (item.open.kind === "session") onSelectSession(item.open.id);
    else openBackgroundTask(sessionId, item.key, "bar", event.currentTarget);
  };
  const closePeek = () => {
    if (peekKey) {
      const task = tasksByKey.get(peekKey);
      if (task) acknowledgeTask(sessionId, task);
      markWorkSeen(
        sessionId,
        items.find((candidate) => candidate.key === peekKey),
      );
    }
    setPeekKey(null);
  };
  return (
    <Box
      ref={ref}
      data-background-work-dock
      data-background-tasks-bar={sessionId}
      data-background-folded={folded || !hasBody ? "true" : "false"}
      sx={{
        borderTop: 1,
        borderColor: "divider",
        minWidth: 0,
        width: "100%",
        maxWidth: desktop ? "100ch" : undefined,
        mx: "auto",
      }}
    >
      {marker}
      <DockHeader
        items={items}
        desktop={desktop}
        folded={folded || !hasBody}
        hasBody={hasBody}
        backgroundActivity={backgroundActivity}
        openAll={openAll}
        toggleFold={() => foldPreference.set(!folded)}
        now={time}
        older={older}
        commands={groups.commands.length}
        historyExpanded={historyExpanded}
        commandsExpanded={commandsExpanded}
        acknowledgeAll={
          tasks.some(canAcknowledge)
            ? () => tasks.filter(canAcknowledge).forEach((task) => acknowledgeTask(sessionId, task))
            : undefined
        }
        toggleHistory={() => {
          foldPreference.set(false);
          setHistoryExpanded(!historyExpanded);
        }}
        toggleCommands={() => {
          foldPreference.set(false);
          if (commandsExpanded) closePeek();
          const old = expandedCommands.get().filter((id) => id !== sessionId);
          expandedCommands.set(commandsExpanded ? old : [...old, sessionId].slice(-500));
        }}
      />
      {!folded && hasBody && (
        <BackgroundDockList
          sessionId={sessionId}
          items={items}
          tasks={tasksByKey}
          transcriptItems={transcriptItems}
          desktop={desktop}
          visible={expandedVisible}
          now={time}
          peekKey={peekKey}
          historyExpanded={historyExpanded}
          commandsExpanded={commandsExpanded}
          onOpen={openItem}
          onOpenAll={openAll}
          onCollapseCommands={() => {
            const peek = items.find(
              (candidate) => candidate.key === peekKey && candidate.kind === "command",
            );
            if (peek) closePeek();
          }}
          onTogglePeek={(item) => {
            closePeek();
            const task = tasksByKey.get(item.key);
            if (task) acknowledgeTask(sessionId, task);
            if (peekKey !== item.key) setPeekKey(item.key);
          }}
          renderInputs={renderInputs}
        />
      )}
      {/* Pending delegated-input controls are never inside the horizontal
          rail, nor hidden by folding or the recent-history grouping. */}
      {renderRemainingInputs?.(folded || !desktop || !hasBody ? [] : items)}
    </Box>
  );
}
