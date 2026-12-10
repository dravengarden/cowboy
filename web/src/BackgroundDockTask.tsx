import { StopCircleOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { useMemo, useLayoutEffect, useRef, type MouseEvent } from "react";
import { BackgroundDockRow } from "./BackgroundDockRow";
import { BackgroundToolDetails, useBackgroundToolOutput } from "./BackgroundToolDetails";
import { type TaskSummary, canAcknowledge, acknowledgeTask } from "./backgroundTaskSummaries";
import {
  type BackgroundWorkItem,
  isTerminalWork,
  outputTail,
  type toolOrigin,
  toolCommand,
} from "./backgroundWorkModel";
import { Sheet } from "./Sheet";
import { SubagentStopConfirm } from "./SubagentCard";
import { useBoundStopConfirm } from "./tasks/useBoundStopConfirm";
import {
  useBackgroundDockActivity,
  type useBackgroundDockParentFacts,
} from "./useBackgroundDockActivity";
import { ChromeAction } from "./ui/workbench/ChromeAction";
import { Text } from "./ui/primitives/layout";
import { uiSize, UI_BORDER } from "./ui/tokens/designTokens";
import { useManagedCall } from "./managedCalls";
import { ResultSection } from "./managedCalls/CallDetailViews";
import { toolResult } from "./tools/result";

interface DockTaskProps {
  sessionId: string;
  task: TaskSummary;
  item: BackgroundWorkItem;
  parent: ReturnType<typeof useBackgroundDockParentFacts>;
  desktop: boolean;
  now: number;
  visible: boolean;
  expanded: boolean;
  origin: ReturnType<typeof toolOrigin>;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
  onTogglePeek: () => void;
}

export function BackgroundDockTask({ parent, item, ...props }: DockTaskProps) {
  const native = !item.provider && (item.toolOnly || item.kind === "subagent");
  const enriched = {
    ...item,
    provider: item.provider ?? (native ? parent.provider : undefined),
    providerVersion: item.providerVersion ?? (native ? parent.providerVersion : undefined),
    providerDigest: item.providerDigest ?? (native ? parent.providerDigest : undefined),
    model: item.model ?? (item.toolOnly ? parent.model : undefined),
    reasoning: item.reasoning ?? (item.toolOnly ? parent.reasoning : undefined),
    route: item.route === parent.machine ? undefined : item.route,
  };
  return item.toolOnly ? (
    <DockToolTask {...props} item={enriched} />
  ) : (
    <DockConversationTask {...props} item={enriched} />
  );
}

type TaskRowProps = Omit<DockTaskProps, "parent">;
type ActionRowProps = Pick<
  TaskRowProps,
  "sessionId" | "task" | "item" | "desktop" | "now" | "onOpen"
> & {
  latest?: string | undefined;
  lastLine?: string | undefined;
  expanded?: boolean | undefined;
};

function DockConversationTask(props: TaskRowProps) {
  if (props.desktop && isTerminalWork(props.item)) return <FinishedConversationTile {...props} />;
  // Do not subscribe ended calls or native subagents to the session store.
  return props.task.watch ? (
    <DockWatchTask {...props} />
  ) : (
    <ActionRow {...props} expanded={undefined} />
  );
}

function FinishedConversationTile(props: TaskRowProps) {
  return (
    <>
      <ActionRow {...props} onOpen={props.onTogglePeek} />
      {props.expanded && <FinishedConversationDetails {...props} />}
    </>
  );
}

function FinishedConversationDetails({ sessionId, task, item, onOpen }: TaskRowProps) {
  const { detail, error } = useManagedCall(
    task.call ? sessionId : null,
    task.call?.call_id ?? null,
    task.call?.updated_at_ms ?? 0,
  );
  return (
    <Box
      data-background-conversation-details
      sx={{ minWidth: 0, borderTop: UI_BORDER.subtle, p: uiSize(6) }}
    >
      <Text
        role="caption"
        tone="secondary"
        sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
      >
        {item.activity}
      </Text>
      {detail ? (
        <ResultSection detail={detail} touch={false} />
      ) : (
        <Text role="body" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {task.call
            ? (error ?? "Loading result…")
            : (task.subagent?.result ?? task.subagent?.error ?? "No result captured.")}
        </Text>
      )}
      <ButtonBase
        onClick={onOpen}
        sx={{ mt: uiSize(4), px: uiSize(6), minHeight: uiSize(24), border: UI_BORDER.subtle }}
      >
        Open details
      </ButtonBase>
    </Box>
  );
}

function DockWatchTask(props: TaskRowProps) {
  // Calls already have a phase/verdict; only a live executor without a
  // loaded local transcript needs the throttled optional activity read.
  const { item, task, visible } = props;
  const latest = useBackgroundDockActivity(
    visible && item.status === "running" && !task.health ? task.watch?.target : undefined,
  );
  return <ActionRow {...props} latest={latest} expanded={undefined} />;
}

function DockToolTask({
  sessionId,
  task,
  item,
  desktop,
  now,
  visible,
  expanded,
  origin,
  onTogglePeek,
}: TaskRowProps) {
  const running = item.status === "running";
  const output = useBackgroundToolOutput(sessionId, task, expanded || (visible && running));
  const localOutput = useMemo(() => {
    if (!running || item.kind !== "command" || origin?.content === undefined) return undefined;
    const last = toolResult(origin.content).blocks.findLast((block) => block.kind === "text");
    return last?.kind === "text" ? outputTail(last.text, 1) : undefined;
  }, [running, item.kind, origin?.content]);
  const lastLine =
    running && task.unified?.output_capability === "stream_offset"
      ? outputTail(output.text, 1) || localOutput || ""
      : localOutput;
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (desktop && expanded) rowRef.current?.scrollIntoView({ block: "nearest" });
  }, [desktop, expanded]);
  return (
    <Box ref={rowRef} sx={{ minWidth: 0 }}>
      <ActionRow
        sessionId={sessionId}
        task={task}
        item={{ ...item, command: toolCommand(task, origin) }}
        desktop={desktop}
        now={now}
        expanded={expanded}
        onOpen={onTogglePeek}
        latest={lastLine}
        lastLine={lastLine}
      />
      {expanded &&
        (desktop ? (
          <BackgroundToolDetails
            sessionId={sessionId}
            task={task}
            origin={origin}
            output={output}
            peek
          />
        ) : (
          <Sheet
            open
            onClose={onTogglePeek}
            title={item.title}
            forceSheet
            portal
            detent
            maxHeight="min(70dvh, 520px)"
          >
            <BackgroundToolDetails
              sessionId={sessionId}
              task={task}
              origin={origin}
              output={output}
              peek
              onOpenInspector={onTogglePeek}
              onQuoted={onTogglePeek}
            />
          </Sheet>
        ))}
    </Box>
  );
}

function ActionRow({ sessionId, task, ...props }: ActionRowProps) {
  const ack = canAcknowledge(task) ? () => acknowledgeTask(sessionId, task) : undefined;
  return props.desktop && task.canStop ? (
    <StoppableRow sessionId={sessionId} task={task} {...props} onAcknowledge={ack} />
  ) : (
    <BackgroundDockRow {...props} onAcknowledge={ack} />
  );
}

/** The dock uses the same current-grant confirmation as the transcript and
 * inspector. It never manufactures a Stop grant or optimistically ends work. */
function StoppableRow({
  sessionId,
  task,
  ...props
}: ActionRowProps & { onAcknowledge?: (() => void) | undefined }) {
  const stop = useBoundStopConfirm(sessionId, task);
  return (
    <>
      <BackgroundDockRow
        {...props}
        latest={stop.stopMessage ?? (stop.stopStopping ? "Stopping…" : props.latest)}
        stopAction={(focused, focusRow) => (
          <Box data-background-dock-stop>
            <ChromeAction
              label="Stop"
              icon={<StopCircleOutlined />}
              appearance="ghost"
              shortcut="X"
              inScope={focused}
              disabled={stop.stopStopping}
              onClick={() => {
                focusRow();
                stop.trigger();
              }}
            />
          </Box>
        )}
      />
      <SubagentStopConfirm
        open={stop.open}
        title={props.item.title}
        noun={task.call ? "call" : task.subagent ? "subagent" : "task"}
        onClose={stop.close}
        onConfirm={stop.confirm}
      />
    </>
  );
}
