import { Box, ButtonBase, CircularProgress, Tooltip } from "@mui/material";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type FocusEvent,
} from "react";
import {
  backgroundLineItems,
  compactLineTime,
  fitBackgroundLine,
  overflowLabel,
  type LineItem,
} from "./backgroundLineModel";
import {
  type TaskSummary,
  acknowledgeTask,
  canAcknowledge,
  useAcknowledgements,
} from "./backgroundTaskSummaries";
import { workModelLabel } from "./backgroundWorkModel";
import { openBackgroundTask } from "./backgroundTaskInspectorState";
import { dispatchLocateTask, focusTaskApprovalSurface } from "./tasks/taskEvents";
import { requestPickSession } from "./sessionPickRequest";
import { openDelegatedTask } from "./delegation/useDelegatedInputs";
import { useBoundStopConfirm } from "./tasks/useBoundStopConfirm";
import { SubagentStopConfirm } from "./SubagentCard";
import { openBackgroundLineAgents } from "./backgroundWorkNavigation";
import { Keycap } from "./ui/primitives/Keycap";
import { tokenVar } from "./ui/themes/variables";
import { uiFocusItemSx } from "./ui/primitives/focusStyles";
import { uiSize, UI_MOTION, UI_TOUCH_TARGET, UI_TYPE } from "./ui/tokens/designTokens";

const GAP = 4;
const keySx = {
  fontFamily: "monospace",
  fontSize: "0.85em",
  border: 1,
  borderColor: "divider",
  borderRadius: "3px",
  px: "3px",
  flexShrink: 0,
} as const;

function attentionLabel(task: TaskSummary, fallback: string): string {
  switch (task.call?.error?.code) {
    case "native_login_required":
    case "authentication_required":
      return "login expired";
    case "all_accounts_out_of_quota":
      return "quota exhausted";
    case "machine_offline":
      return "Machine offline";
    case "astra_max_approval_required":
    case "preset_approval_required":
      return "waiting for approval";
  }
  return fallback.charAt(0).toLowerCase() + fallback.slice(1);
}

function LineContent({
  item,
  now,
  first,
  desktop,
}: {
  item: LineItem;
  now: number;
  first: boolean;
  desktop: boolean;
}) {
  if (item.kind === "tally")
    return (
      <Box component="span" sx={{ color: "text.secondary" }}>
        {[
          item.done && "✓" + item.done,
          item.failed && "✕" + item.failed,
          item.acknowledged && "⚠" + item.acknowledged,
        ]
          .filter(Boolean)
          .join("  ")}
      </Box>
    );
  const { work } = item;
  const failed = work.status === "failed";
  const finished = work.finishedAtMs ?? now;
  const elapsed =
    work.startedAtMs === undefined
      ? ""
      : compactLineTime((item.kind === "recent" ? finished : now) - work.startedAtMs);
  const detail =
    item.kind === "attention"
      ? attentionLabel(item.task, work.activity)
      : item.kind === "recent"
        ? [
            failed ? "failed" : elapsed,
            now - finished < 60_000 ? "just now" : compactLineTime(now - finished) + " ago",
          ]
            .filter(Boolean)
            .join(" · ")
        : elapsed;
  return (
    <>
      {item.kind === "running" ? (
        <CircularProgress
          size={uiSize(12)}
          thickness={5}
          sx={{ flexShrink: 0, color: "text.secondary" }}
        />
      ) : (
        <Box
          component="span"
          sx={{
            flexShrink: 0,
            color: failed
              ? "error.main"
              : item.kind === "attention"
                ? "warning.main"
                : work.status === "done"
                  ? "success.main"
                  : "text.secondary",
          }}
        >
          {item.kind === "attention" ? "⚠" : failed ? "✕" : work.status === "done" ? "✓" : "Ⅱ"}
        </Box>
      )}
      <Box
        component="span"
        sx={{
          flex: "0 1 auto",
          minWidth: 0,
          maxWidth: "30ch",
          overflow: "hidden",
          textOverflow: "ellipsis",
          fontWeight: item.kind === "attention" ? 700 : 400,
        }}
      >
        {item.kind === "running" && work.title.length > 30
          ? work.title.slice(0, 29).trimEnd() + "…"
          : work.title}
      </Box>
      <Box
        component="span"
        sx={{
          flexShrink: item.kind === "attention" ? 1 : 0,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          color: "text.secondary",
        }}
      >
        {detail}
      </Box>
      {first && desktop && item.kind === "attention" && (
        <Box component="span" sx={{ ...keySx, ".MuiButtonBase-root:focus &": { display: "none" } }}>
          ␣A
        </Box>
      )}
    </>
  );
}

function chipSx(desktop: boolean, attention: boolean) {
  return {
    display: "inline-flex",
    justifyContent: "flex-start",
    alignItems: "center",
    gap: "4px",
    px: "5px",
    height: desktop ? uiSize(24) : UI_TOUCH_TARGET.frequent,
    maxWidth: "100%",
    minWidth: desktop ? 0 : UI_TOUCH_TARGET.frequent,
    whiteSpace: "nowrap",
    borderRadius: "4px",
    font: "inherit",
    textAlign: "left",
    // Keep the semantic tint on a separate paint layer from ButtonBase's
    // coarse-pointer hover/focus background overrides.
    bgcolor: "transparent",
    backgroundImage: attention
      ? `linear-gradient(${tokenVar("status.warning.bg")}, ${tokenVar("status.warning.bg")})`
      : undefined,
    "&:focus": {
      bgcolor: attention ? "transparent" : "action.focus",
      ...uiFocusItemSx(true),
    },
  } as const;
}

function LineChip({
  item,
  now,
  first,
  desktop,
  sessionId,
  open,
}: {
  item: LineItem;
  now: number;
  first: boolean;
  desktop: boolean;
  sessionId: string;
  open: () => void;
}) {
  const chipRef = useRef<HTMLButtonElement>(null);
  const work = "work" in item ? item.work : undefined;
  const task = "task" in item ? item.task : undefined;
  const tooltip = work
    ? [
        item.kind === "attention" ? "Needs you" : work.status,
        work.title,
        workModelLabel(work),
        work.route,
        work.activity,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Completed · Failed · Acknowledged blockers";
  return (
    <>
      <Tooltip title={tooltip}>
        <ButtonBase
          ref={chipRef}
          data-background-line-chip
          data-line-key={lineItemKey(item)}
          data-background-work-row={work?.key}
          data-work-status={work?.status}
          data-line-kind={item.kind}
          data-line-ack={task && canAcknowledge(task) ? "true" : undefined}
          data-line-locate={task?.anchorSeq != null ? "true" : undefined}
          data-line-stop={task?.canStop ? "true" : undefined}
          onClick={open}
          sx={chipSx(desktop, item.kind === "attention")}
        >
          <LineContent item={item} now={now} first={first} desktop={desktop} />
          {desktop && (
            <Box
              component="span"
              sx={{
                display: "none",
                ".MuiButtonBase-root:focus &": { display: "inline-flex" },
                gap: "4px",
              }}
            >
              <Box component="span" sx={keySx}>
                ⏎
              </Box>
              {task && canAcknowledge(task) && (
                <Box component="span" sx={keySx}>
                  a
                </Box>
              )}
            </Box>
          )}
        </ButtonBase>
      </Tooltip>
      {desktop && task && <ChipActions sessionId={sessionId} task={task} chipRef={chipRef} />}
    </>
  );
}

function ChipActions({
  sessionId,
  task,
  chipRef,
}: {
  sessionId: string;
  task: TaskSummary;
  chipRef: RefObject<HTMLButtonElement | null>;
}) {
  const stop = useBoundStopConfirm(sessionId, task);
  useEffect(() => {
    const parent = chipRef.current;
    if (!parent) return;
    const action = (event: Event) => {
      switch ((event as CustomEvent<string>).detail) {
        case "a": {
          const line = parent.closest<HTMLElement>("[data-background-line]");
          acknowledgeTask(sessionId, task);
          requestAnimationFrame(() => {
            if (!parent.isConnected)
              line?.querySelector<HTMLElement>("[data-background-line-chip]")?.focus();
          });
          break;
        }
        case "x":
          stop.trigger();
          break;
        case "L":
          dispatchLocateTask(sessionId, task.key);
          break;
      }
    };
    parent.addEventListener("background-line-action", action);
    return () => parent.removeEventListener("background-line-action", action);
  }, [sessionId, task, stop, chipRef]);
  return (
    <>
      {stop.open && (
        <SubagentStopConfirm
          open={stop.open}
          title={task.title}
          noun={task.call ? "call" : task.subagent ? "subagent" : "task"}
          onClose={stop.close}
          onConfirm={stop.confirm}
        />
      )}
    </>
  );
}

function lineItemKey(item: LineItem): string {
  return "work" in item ? item.work.key : "tally";
}

function useLineFocus() {
  const [focused, setFocused] = useState<string | null>(null);
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const chip = event.target.closest<HTMLElement>("[data-background-line-chip]");
    setFocused(chip?.dataset.lineKey ?? null);
  };
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
  };
  return { focused, onFocus, onBlur };
}

interface BarProps {
  sessionId: string;
  desktop: boolean;
  tasks: readonly TaskSummary[];
  now?: number;
  onSelectSession?: (id: string) => void;
}

function useLineFit(ref: RefObject<HTMLDivElement | null>, length: number, desktop: boolean) {
  const [shown, setShown] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !length) return;
    const measure = () => {
      const row = node.querySelector<HTMLElement>("[data-line-measure]");
      if (!row) return;
      const widths = [...row.querySelectorAll<HTMLElement>("[data-measure-item]")].map(
        (el) => el.getBoundingClientRect().width,
      );
      const overflow = [...row.querySelectorAll<HTMLElement>("[data-measure-overflow]")].map(
        (el) => el.getBoundingClientRect().width,
      );
      setShown(fitBackgroundLine(widths, overflow, row.clientWidth, desktop ? 3 : 2, GAP));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const element of node.querySelectorAll("[data-line-measure] > *"))
      observer.observe(element);
    return () => observer.disconnect();
  });
  return Math.min(shown, length);
}

export function BackgroundTasksBarView({
  sessionId,
  desktop,
  tasks,
  now,
  onSelectSession = openDelegatedTask,
}: BarProps) {
  const ack = useAcknowledgements(sessionId);
  const [clock, setClock] = useState(Date.now);
  const time = now ?? Math.max(clock, Date.now());
  const items = backgroundLineItems(tasks, time, ack);
  const ref = useRef<HTMLDivElement>(null);
  const shown = useLineFit(ref, items.length, desktop);
  const focus = useLineFocus();
  // If showing the focused chip's verbs folds the last item, keep keyboard
  // ownership on the overflow entry rather than dropping focus to the page.
  useLayoutEffect(() => {
    if (!focus.focused || focus.focused === "overflow") return;
    if (items.slice(0, shown).some((item) => lineItemKey(item) === focus.focused)) return;
    ref.current
      ?.querySelector<HTMLElement>('[data-line-key="overflow"]')
      ?.focus({ preventScroll: true });
  }, [focus.focused, items, shown]);

  useEffect(() => {
    if (!items.length || now !== undefined) return;
    const timer = setInterval(() => {
      if (!document.hidden) setClock(Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, [items.length > 0, now]);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const acknowledgeAll = () => {
      items.forEach((item) => {
        if (item.kind === "attention" && canAcknowledge(item.task))
          acknowledgeTask(sessionId, item.task);
      });
      requestAnimationFrame(() => {
        if (!node.contains(document.activeElement))
          node.querySelector<HTMLElement>("[data-background-line-chip]")?.focus();
      });
    };
    node.addEventListener("background-line-ack-all", acknowledgeAll);
    return () => node.removeEventListener("background-line-ack-all", acknowledgeAll);
  }, [ref, items, sessionId]);
  const openAll = () =>
    desktop ? openBackgroundLineAgents(sessionId) : openBackgroundTask(sessionId, null, "bar");
  const open = (item: LineItem) => {
    if (!("task" in item)) return openAll();
    const { task, work } = item;
    if (
      item.kind === "attention" &&
      (task.source === "approval" || (!task.watch && task.pendingRequests > 0)) &&
      focusTaskApprovalSurface(sessionId, task)
    )
      return;
    if (item.kind === "attention") acknowledgeTask(sessionId, task);
    if (desktop && work.open.kind === "session") onSelectSession(work.open.id);
    else if (!desktop && item.kind !== "attention") openAll();
    else if (work.open.kind === "session") onSelectSession(work.open.id);
    else openBackgroundTask(sessionId, work.key, "bar");
  };
  return (
    <>
      {items.length > 0 && (
        <Box
          ref={ref}
          data-background-line
          onFocusCapture={focus.onFocus}
          onBlurCapture={focus.onBlur}
          data-line-ack-all={
            items.some((item) => item.kind === "attention" && canAcknowledge(item.task))
              ? ""
              : undefined
          }
          data-desktop-region={desktop ? "prompt.background" : undefined}
          data-background-tasks-bar={sessionId}
          sx={{
            position: "relative",
            minWidth: 0,
            width: "100%",
            boxSizing: "border-box",
            pr: desktop ? uiSize(36) : 0,
            flexShrink: 0,
            fontSize: desktop ? UI_TYPE.base : "0.8rem",
            borderRadius: "4px",
            "&:focus-within:not([data-desktop-focused=true])": {
              outline: desktop ? "1px solid" : undefined,
              outlineColor: "primary.main",
            },
          }}
        >
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: `${GAP}px`, alignItems: "center" }}>
            {items.slice(0, shown).map((item, index) => (
              <LineChip
                key={"work" in item ? item.work.key : "tally"}
                item={item}
                now={time}
                first={index === 0}
                desktop={desktop}
                sessionId={sessionId}
                open={() => open(item)}
              />
            ))}
            {shown < items.length && (
              <ButtonBase
                data-background-line-chip
                data-line-kind="overflow"
                data-line-key="overflow"
                sx={{ ...chipSx(desktop, false), color: "text.secondary" }}
                onClick={openAll}
              >
                {overflowLabel(items.slice(shown))}
                {desktop && (
                  <Box
                    component="span"
                    sx={{
                      ...keySx,
                      display: "none",
                      ".MuiButtonBase-root:focus &": { display: "inline" },
                    }}
                  >
                    ⏎
                  </Box>
                )}
              </ButtonBase>
            )}
          </Box>
          {desktop && (
            <ButtonBase
              aria-label="Background tasks (Space G)"
              onClick={openAll}
              sx={{ position: "absolute", top: "3px", right: "3px", maxWidth: uiSize(30) }}
            >
              <Keycap keys="␣G" size="xs" scope="global" />
            </ButtonBase>
          )}
          <LineMeasurement items={items} desktop={desktop} time={time} focused={focus.focused} />
        </Box>
      )}
    </>
  );
}

/** A stable, left-aligned tail slot inside the column-reverse transcript.
 * Commit intrinsic chip height in one layout, then fade new content rather
 * than relaying out the scrolling transcript on every animation frame.
 * The reverse-flow bottom (scrollTop=0) remains the follow anchor. */
export function TranscriptBackgroundLine({ sessionId, desktop, tasks, now }: BarProps) {
  return (
    <Box
      data-transcript-background-slot
      sx={{
        width: "100%",
        display: "flow-root",
        flex: "0 0 auto",
        "@keyframes backgroundLineEnter": { from: { opacity: 0 }, to: { opacity: 1 } },
        "& > [data-background-line]": {
          animation: `backgroundLineEnter ${UI_MOTION.fast}`,
          "@media (prefers-reduced-motion: reduce)": { animation: "none" },
        },
      }}
    >
      <BackgroundTasksBarView
        sessionId={sessionId}
        desktop={desktop}
        tasks={tasks}
        {...(now === undefined ? {} : { now })}
        onSelectSession={desktop ? openDelegatedTask : requestPickSession}
      />
    </Box>
  );
}

function LineMeasurement({
  items,
  desktop,
  time,
  focused,
}: {
  items: readonly LineItem[];
  desktop: boolean;
  time: number;
  focused: string | null;
}) {
  return (
    <Box
      aria-hidden="true"
      data-line-measure
      sx={{
        position: "absolute",
        visibility: "hidden",
        pointerEvents: "none",
        left: 0,
        right: desktop ? uiSize(36) : 0,
        top: 0,
        height: 0,
        overflow: "hidden",
      }}
    >
      {items.map((item, index) => (
        <Box
          key={"work" in item ? item.work.key : "tally"}
          data-measure-item
          sx={chipSx(desktop, item.kind === "attention")}
        >
          <LineContent
            item={item}
            now={time}
            first={index === 0 && focused !== lineItemKey(item)}
            desktop={desktop}
          />
          {desktop && focused === lineItemKey(item) && (
            <Box component="span" sx={{ display: "inline-flex", gap: "4px" }}>
              <Box component="span" sx={keySx}>
                ⏎
              </Box>
              {"task" in item && canAcknowledge(item.task) && (
                <Box component="span" sx={keySx}>
                  a
                </Box>
              )}
            </Box>
          )}
        </Box>
      ))}
      {items.map((_, index) => (
        <Box key={index} data-measure-overflow sx={chipSx(desktop, false)}>
          {overflowLabel(items.slice(index))}
          {desktop && focused === "overflow" && (
            <Box component="span" sx={keySx}>
              ⏎
            </Box>
          )}
        </Box>
      ))}
    </Box>
  );
}
