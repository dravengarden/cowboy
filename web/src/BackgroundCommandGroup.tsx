import { Box, ButtonBase } from "@mui/material";
import { ChevronRight, ExpandMore, ListAltOutlined } from "@mui/icons-material";
import { persisted, useStore } from "@cowboy/state-store";
import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import type { BackgroundWorkItem } from "./backgroundWorkModel";
import { oneLine, outputTail } from "./backgroundWorkModel";
import { commandGroupSummary, fullCommandLabel } from "./backgroundCommandSummary";
import type { TaskSummary } from "./backgroundTaskSummaries";
import type { TaskToolOrigin } from "./backgroundTaskOrigins";
import { toolResult } from "./tools/result";
import { useBackgroundToolOutput } from "./BackgroundToolDetails";
import { Text } from "./ui/primitives/layout";
import { uiFocusItemSx } from "./ui/primitives/focusStyles";
import { UI_BORDER, UI_ICON, UI_RADIUS, UI_WEIGHT, uiSize } from "./ui/tokens/designTokens";

// A per-session device preference, not the dock's explicit global fold.
// Bound the remembered sessions just like task acknowledgements.
const expandedSessions = persisted<string[]>("cowboy:background-work:expanded-commands", [], {
  serialize: JSON.stringify,
  deserialize: (raw) => {
    try {
      const list: unknown = JSON.parse(raw);
      return Array.isArray(list)
        ? list.filter((id): id is string => typeof id === "string").slice(-500)
        : [];
    } catch {
      return [];
    }
  },
});

interface CommandGroupProps {
  sessionId: string;
  commands: readonly BackgroundWorkItem[];
  now: number;
  desktop: boolean;
  visible: boolean;
  tasks: ReadonlyMap<string, TaskSummary>;
  originFor: (task: TaskSummary) => TaskToolOrigin | undefined;
  row: (item: BackgroundWorkItem) => ReactNode;
  onOpenAll: (event: MouseEvent<HTMLElement>) => void;
  onCollapse: () => void;
}

export function BackgroundCommandGroup(props: CommandGroupProps) {
  const {
    sessionId,
    commands,
    now,
    desktop,
    visible,
    tasks,
    originFor,
    row,
    onOpenAll,
    onCollapse,
  } = props;
  const expanded = useStore(expandedSessions).includes(sessionId);
  const group = useRef<HTMLDivElement>(null);
  const reveal = useRef(false);
  useLayoutEffect(() => {
    // Opening from this pane reveals the newly inserted rows. Merely
    // restoring its persisted preference must never jump the transcript.
    if (expanded && reveal.current) {
      reveal.current = false;
      group.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [expanded]);
  const summary = commandGroupSummary(commands, now);
  const leadTask = summary.lead ? tasks.get(summary.lead.key) : undefined;
  const toggle = () => {
    const previous = expandedSessions.get();
    if (expanded) {
      onCollapse();
      expandedSessions.set(previous.filter((id) => id !== sessionId));
    } else {
      reveal.current = true;
      expandedSessions.set([...previous.filter((id) => id !== sessionId), sessionId].slice(-500));
    }
  };
  const label = [summary.runningText, summary.failureText, summary.otherText]
    .filter(Boolean)
    .join(" · ");
  if (!desktop) return <MobileCommandSummary summary={summary} label={label} onOpen={onOpenAll} />;
  const Chevron = expanded ? ExpandMore : ChevronRight;
  return (
    <Box
      ref={group}
      data-background-command-group
      sx={{ minWidth: 0, borderTop: UI_BORDER.subtle }}
    >
      <ButtonBase
        data-background-dock-summary="commands"
        data-desktop-transcript-stop="background"
        aria-expanded={expanded}
        aria-label={`${expanded ? "Collapse" : "Expand"} commands, ${label}${summary.lead ? `, ${fullCommandLabel(summary.lead)}` : ""}`}
        title={summary.lead ? fullCommandLabel(summary.lead) : label}
        onClick={toggle}
        sx={{
          width: "100%",
          minWidth: 0,
          height: uiSize(26),
          px: uiSize(4),
          gap: uiSize(5),
          justifyContent: "flex-start",
          borderRadius: `${UI_RADIUS.control}px`,
          "&:focus-visible, &.Mui-focusVisible": uiFocusItemSx(true),
          "&:hover": { bgcolor: "action.hover" },
        }}
      >
        <Chevron sx={{ fontSize: UI_ICON.sm, flexShrink: 0, color: "text.secondary" }} />
        <Box
          sx={{
            display: "flex",
            gap: uiSize(6),
            flex: 1,
            minWidth: 0,
            alignItems: "center",
            overflow: "hidden",
          }}
        >
          {summary.runningText && (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(4),
                flex: "0 1 auto",
                minWidth: 0,
              }}
            >
              <Text role="micro" sx={{ whiteSpace: "nowrap", flexShrink: 0 }}>
                {summary.runningCount} ·
              </Text>
              <Text role="mono" truncate sx={{ flex: "0 1 auto" }}>
                {summary.leadLabel}
              </Text>
              {summary.leadTime && (
                <Text
                  role="micro"
                  tabular
                  tone="secondary"
                  sx={{ whiteSpace: "nowrap", flexShrink: 0 }}
                >
                  {summary.leadTime}
                </Text>
              )}
            </Box>
          )}
          {summary.failureText && (
            <Text role="micro" truncate tone="error" sx={{ flex: "0 0 auto", maxWidth: "50%" }}>
              ✕ {summary.failureText}
            </Text>
          )}
          {summary.otherText && (
            <Text role="micro" truncate tone="muted" sx={{ flex: "0 1 auto" }}>
              {!summary.runningText &&
                !summary.failureText &&
                `${commands.length} ${commands.length === 1 ? "command" : "commands"} · `}
              {summary.otherText}
            </Text>
          )}
          {leadTask && !expanded && (
            <CommandTail
              key={leadTask.key}
              sessionId={sessionId}
              task={leadTask}
              origin={originFor(leadTask)}
              visible={visible}
            />
          )}
        </Box>
      </ButtonBase>
      {expanded && commands.map(row)}
    </Box>
  );
}

function MobileCommandSummary({
  summary,
  label,
  onOpen,
}: {
  summary: ReturnType<typeof commandGroupSummary>;
  label: string;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
}) {
  return (
    <ButtonBase
      data-background-dock-summary="commands-mobile"
      aria-label={"Open commands, " + label}
      onClick={onOpen}
      sx={{
        flex: "0 0 min(70%, 260px)",
        minWidth: 0,
        minHeight: 44,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "flex-start",
        gap: uiSize(3),
        p: uiSize(6),
        border: UI_BORDER.subtle,
        borderRadius: `${UI_RADIUS.control}px`,
        bgcolor: "background.paper",
        textAlign: "left",
      }}
    >
      {summary.counts.running > 0 && (
        <Text role="body" weight={UI_WEIGHT.medium}>
          ▸ {summary.runningCount}
        </Text>
      )}
      {summary.counts.failed > 0 && (
        <Text role="body" weight={UI_WEIGHT.medium} tone="error">
          ✕ {summary.counts.failed} failed {summary.counts.failed === 1 ? "command" : "commands"}
        </Text>
      )}
      {summary.counts.running === 0 && summary.counts.failed === 0 && (
        <Text role="body" weight={UI_WEIGHT.medium}>
          {summary.mobileTitle}
        </Text>
      )}
      {summary.otherText && (
        <Text role="micro" tone="muted">
          {summary.otherText}
        </Text>
      )}
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4) }}>
        <ListAltOutlined sx={{ fontSize: UI_ICON.sm }} />
        <Text role="micro" tone="secondary">
          Open tasks
        </Text>
      </Box>
    </ButtonBase>
  );
}

/** Read/watch only the collapsed group's lead command. Expanded rows own
 * their existing output subscriptions. No per-command hidden polling. */
function CommandTail({
  sessionId,
  task,
  origin,
  visible,
}: {
  sessionId: string;
  task: TaskSummary;
  origin: TaskToolOrigin | undefined;
  visible: boolean;
}) {
  const output = useBackgroundToolOutput(sessionId, task, visible);
  const local = toolResult(origin?.content).blocks.findLast((block) => block.kind === "text");
  const line = oneLine(outputTail(output.text || (local?.kind === "text" ? local.text : ""), 1));
  return line ? (
    <Text
      role="mono"
      truncate
      tone="muted"
      sx={{ flex: "1 1 0", textAlign: "left" }}
      data-background-command-tail
    >
      · {line}
    </Text>
  ) : null;
}
