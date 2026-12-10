import { Box } from "@mui/material";
import {
  ContentCopyOutlined,
  FormatQuoteOutlined,
  MyLocation,
  OpenInNew,
  StopCircleOutlined,
} from "@mui/icons-material";
import { ScrollEdges } from "@cowboy/app-shell";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TaskSummary } from "./backgroundTaskSummaries";
import { observedTaskTimeLabel, observedTaskKindLabel } from "./tasks/unifiedTasks";
import {
  backgroundWorkItem,
  toolOrigin,
  toolCommand,
  workPreview,
  outputTail,
  workTime,
} from "./backgroundWorkModel";
import { outputAtTail } from "./tasks/outputPresentation";
import { useTaskOutput } from "./tasks/useTaskOutput";
import { useBoundStopConfirm } from "./tasks/useBoundStopConfirm";
import { isTaskEnded } from "./tasks/taskTree";
import { requestSessionReveal } from "./sessionReveal";
import { openBackgroundTask } from "./backgroundTaskInspectorState";
import { quoteTaskToPrompt } from "./tasks/taskEvents";
import { useSessionById, useSessionModelOption } from "./useSessionMetaStore";
import { useServices } from "./services/context";
import { SubagentStopConfirm } from "./SubagentCard";
import { ProviderIcon } from "./ProviderIcon";
import { ChromeAction } from "./ui/workbench/ChromeAction";
import { StatusGlyph } from "./ui/primitives/StatusGlyph";
import { MicroBadge } from "./ui/primitives/MicroBadge";
import { Text } from "./ui/primitives/layout";
import { UI_BORDER, UI_FONT_FAMILY, UI_RADIUS, uiSize } from "./ui/tokens/designTokens";
import { usePresentationClock } from "./tasks/presentationClock";

export function useBackgroundToolOutput(sessionId: string, task: TaskSummary, enabled = true) {
  return useTaskOutput(
    sessionId,
    task.unified?.task_id ?? task.key,
    !isTaskEnded(task),
    enabled && task.unified?.output_capability === "stream_offset",
    500,
  );
}

function TailOutput({ text, peek }: { text: string; peek: boolean }) {
  const scroll = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [held, setHeld] = useState<string | null>(null);
  const visible = held ?? (peek ? outputTail(text) : text);
  useLayoutEffect(() => {
    if (following.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [visible]);
  return (
    <Box
      ref={scroll}
      data-background-output-tail
      onScroll={(event) => {
        const node = event.currentTarget;
        const atTail = outputAtTail(node.scrollHeight, node.scrollTop, node.clientHeight);
        if (following.current !== atTail) {
          following.current = atTail;
          setHeld(atTail ? null : visible);
        }
      }}
      sx={{ maxHeight: peek ? uiSize(180) : undefined, overflow: "auto", position: "relative" }}
    >
      <Box
        component="pre"
        sx={{
          m: 0,
          fontFamily: UI_FONT_FAMILY.mono,
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {visible}
      </Box>
      <ScrollEdges />
    </Box>
  );
}

export function BackgroundToolDetails({
  sessionId,
  task,
  output,
  peek = false,
  origin,
  onLocate,
  onOpenInspector,
  stopTrigger,
  onStopTriggerConsumed,
  onQuoted,
  live = true,
}: {
  sessionId: string;
  task: TaskSummary;
  output: ReturnType<typeof useBackgroundToolOutput>;
  origin?: ReturnType<typeof toolOrigin>;
  peek?: boolean;
  onLocate?: (() => void) | undefined;
  onOpenInspector?: (() => void) | undefined;
  live?: boolean;
  onQuoted?: (() => void) | undefined;
  stopTrigger?: { key: string; nonce: number } | null | undefined;
  onStopTriggerConsumed?: (() => void) | undefined;
}) {
  const item = backgroundWorkItem(task);
  const session = useSessionById(sessionId);
  const model = useSessionModelOption(sessionId);
  const { clipboard } = useServices();
  const stop = useToolStopGuard(sessionId, task, stopTrigger, onStopTriggerConsumed);
  const now = usePresentationClock(!isTaskEnded(task)) || Date.now();
  const command = toolCommand(task, origin) ?? item.title;
  const anchor = origin ? Number(origin.key) : task.anchorSeq;
  const canJump = anchor !== null && Number.isSafeInteger(anchor) && anchor >= 0;
  const timing = task.unified
    ? (observedTaskTimeLabel(task.unified, now) ?? workTime(item, now))
    : workTime(item, now);
  const glyph =
    item.status === "queued"
      ? "waiting"
      : item.status === "needs_you"
        ? "interrupted"
        : item.status;
  return (
    <Box
      data-background-tool-details
      data-task-observed-summary={task.source === "observed" ? "" : undefined}
      sx={{
        minWidth: 0,
        p: uiSize(6),
        border: UI_BORDER.subtle,
        borderRadius: `${UI_RADIUS.control}px`,
      }}
    >
      <Box
        data-task-reader-header={peek ? undefined : ""}
        sx={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: uiSize(4),
          mb: uiSize(6),
        }}
      >
        {!peek && (
          <>
            <StatusGlyph status={glyph} tooltip={false} />
            <Text role="mono" truncate sx={{ flex: "1 1 30%", minWidth: 0 }}>
              {workPreview({ ...item, command })}
            </Text>
            <MicroBadge id="elapsed" label="Elapsed" icon={timing} tooltip={false} />
          </>
        )}
        <ToolCapabilityBadge task={task} />
        {live && task.canStop && task.unified?.stop_capability === "supported" && (
          <Box data-task-detail-stop>
            <ChromeAction
              label="Stop"
              icon={<StopCircleOutlined />}
              disabled={stop.stopStopping}
              onClick={stop.trigger}
            />
          </Box>
        )}
        {(item.kind === "command" || item.command) && (
          <ChromeAction
            label="Copy command"
            icon={<ContentCopyOutlined />}
            onClick={() => void clipboard.copyText(command)}
          />
        )}
        {output.text && (
          <ChromeAction
            label="Copy output"
            icon={<ContentCopyOutlined />}
            onClick={() => void clipboard.copyText(output.text)}
          />
        )}
        <ChromeAction
          label="Quote to Prompt"
          icon={<FormatQuoteOutlined />}
          onClick={() =>
            quoteTaskToPrompt(sessionId, task, onQuoted, [command, outputTail(output.text)].filter(Boolean).join("\n"))
          }
        />
        {canJump && (
          <ChromeAction
            label="Jump to call"
            icon={<MyLocation />}
            onClick={() => {
              if (peek) onOpenInspector?.();
              if (origin || !onLocate) requestSessionReveal(sessionId, session, anchor! + 1);
              else onLocate();
            }}
          />
        )}
        {peek && (
          <ChromeAction
            label="Open in inspector"
            icon={<OpenInNew />}
            onClick={() => {
              onOpenInspector?.();
              openBackgroundTask(sessionId, task.key, "bar");
            }}
          />
        )}
      </Box>
      {stop.stopMessage && <Text tone="warning">{stop.stopMessage}</Text>}
      <ToolDetailFacts task={task} item={item} command={command} origin={origin} session={session} model={model} now={now} />
      {output.text && <TailOutput text={output.text} peek={peek} />}
      {output.error && <Text tone="muted">{output.error}</Text>}
      <SubagentStopConfirm
        open={stop.open}
        title={item.title}
        noun="task"
        onClose={stop.close}
        onConfirm={stop.confirm}
      />
    </Box>
  );
}

function ToolDetailFacts({task, item, command, origin, session, model, now}: {
  task: TaskSummary;
  item: ReturnType<typeof backgroundWorkItem>;
  command: string;
  origin: ReturnType<typeof toolOrigin>;
  session: ReturnType<typeof useSessionById>;
  model: string | undefined;
  now: number;
}) {
  const input =
    origin?.rawInput && typeof origin.rawInput === "object"
      ? (origin.rawInput as Record<string, unknown>)
      : undefined;
  const cwd = input?.["cwd"] ?? input?.["workdir"];
  const facts = [
    ["Kind", task.unified ? observedTaskKindLabel(task.unified) : undefined],
    [item.kind === "command" || item.command ? "Command" : "Task", command],
    [
      typeof cwd === "string" ? "cwd" : "cwd (session)",
      typeof cwd === "string" ? cwd : session?.cwd,
    ],
    ["Machine", item.route ?? session?.machine_id],
    [
      "Started",
      item.startedAtMs === undefined
        ? undefined
        : new Date(item.startedAtMs).toLocaleString() +
          (workTime(item, now)
            ? ` · ${workTime(item, now)} ${item.finishedAtMs === undefined ? "ago" : "duration"}`
            : ""),
    ],
    ["Elapsed / Duration", workTime(item, now)],
    ["Due", item.dueAtMs === undefined ? undefined : new Date(item.dueAtMs).toLocaleString()],
    [
      "Launched by (session)",
      [
        session?.title,
        session?.provider,
        model,
        origin
          ? `${origin.toolName || origin.title} · #${origin.key}`
          : task.anchorSeq === null
            ? undefined
            : `event #${task.anchorSeq}`,
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    ["Exit", item.exit],
    [
      "Outcome",
      task.unified?.outcome_detail && !item.exit ? task.unified.outcome_detail : undefined,
    ],
    [
      "Reporting",
      task.unified?.reporting_freshness === "stale"
        ? "Not reporting (stale)"
        : task.unified?.reporting_freshness === "unreported"
          ? "Unreported"
          : undefined,
    ],
    ["Task id", task.unified?.task_id ?? task.key],
  ].filter(([, value]) => value);
  return (
      <Box
        component="dl"
        sx={{
          m: 0,
          display: "grid",
          gridTemplateColumns: "max-content minmax(0,1fr)",
          gap: uiSize(4),
        }}
      >
        {facts.map(([label, value]) => (
          <Box key={label} sx={{ display: "contents" }}>
            <Box component="dt">
              <Text role="micro" tone="muted">
                {label}
              </Text>
            </Box>
            <Box
              component="dd"
              sx={{ m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", userSelect: "text" }}
            >
              <Text role="mono">
                {label === "Launched by (session)" && session?.provider && (
                  <ProviderIcon
                    provider={session.provider}
                    sx={{ fontSize: "inherit", mr: uiSize(3) }}
                  />
                )}
                {value}
              </Text>
            </Box>
          </Box>
        ))}
      </Box>
  );
}

function ToolCapabilityBadge({task}: {task: TaskSummary}) {
  return (
    <>
        {task.unified?.output_capability !== "stream_offset" && (
          <MicroBadge
            id="capability"
            label={
              task.canStop
                ? "The provider does not expose live output through this task."
                : "The native provider does not expose live output or a remote Stop grant."
            }
            icon={
              task.unified?.source === "direct_native_observed"
                ? "native · no live output"
                : "no live output"
            }
          />
        )}
    </>
  );
}

function useToolStopGuard(sessionId: string, task: TaskSummary, stopTrigger?: {key: string; nonce: number} | null, onStopTriggerConsumed?: () => void) {
  const stop = useBoundStopConfirm(sessionId, task);
  const handledStop = useRef(0);
  useEffect(() => {
    if (!stopTrigger || stopTrigger.key !== task.key || stopTrigger.nonce === handledStop.current) return;
    handledStop.current = stopTrigger.nonce;
    stop.trigger();
    onStopTriggerConsumed?.();
  }, [stop, stopTrigger, task.key, onStopTriggerConsumed]);
  return stop;
}
