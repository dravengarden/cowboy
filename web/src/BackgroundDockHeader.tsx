import { Box, ButtonBase } from "@mui/material";
import {
  CallSplitOutlined,
  ExpandLess,
  ExpandMore,
  ListAltOutlined,
  ScheduleOutlined,
} from "@mui/icons-material";
import {
  type BackgroundWorkItem,
  isTerminalWork,
  workDockTime,
  workTier,
} from "./backgroundWorkModel";
import { HintTooltip } from "./HintTooltip";
import { Text } from "./ui/primitives/layout";
import { MicroBadge } from "./ui/primitives/MicroBadge";
import { LoadingMark } from "./ui/primitives/StatusBadge";
import { ChromeAction } from "./ui/workbench/ChromeAction";
import { MetricTooltipWidget } from "./ui/tooltip/TooltipWidgets";
import { uiSize, UI_DEFAULT_ROOT_PX } from "./ui/tokens/designTokens";

const WORK_COUNTS = [
  { status: "needs_you", glyph: "!", tone: "warning", label: "needs you" },
  { status: "failed", glyph: "✕", tone: "neutral", label: "failed" },
  { status: "queued", glyph: "◷", tone: "neutral", label: "queued" },
  { status: "interrupted", glyph: "Ⅱ", tone: "neutral", label: "interrupted" },
  { status: "done", glyph: "✓", tone: "neutral", label: "done" },
] as const;

function dockMetrics(items: readonly BackgroundWorkItem[], desktop: boolean) {
  const tierMetrics = (
    [
      ["agent", "agents", "◌"],
      ["call", "calls", "◌"],
      ["automation", "tasks", "◌"],
      ["command", "cmds", "▸"],
    ] as const
  ).map(([tier, label, glyph]) => ({
    id: tier,
    glyph,
    tone: "neutral" as const,
    label,
    count: items.filter(
      (item) =>
        item.status === "running" &&
        (tier === "automation"
          ? item.kind === "automation"
          : workTier(item) === tier && item.kind !== "automation"),
    ).length,
    tier: true,
  }));
  const states = WORK_COUNTS.map((count) => ({
    ...count,
    id: count.status,
    count: items.filter((item) => item.status === count.status).length,
    tier: false,
  }));
  // Attention remains the first count even when the narrow header scrolls.
  if (desktop)
    return [
      states[0]!,
      {
        id: "running",
        label: "running",
        glyph: "⟳",
        tone: "neutral" as const,
        tier: true,
        count: items.filter((item) => item.status === "running").length,
      },
      ...states.slice(1),
    ].filter((count) => count.count);
  return [states[0]!, ...tierMetrics, ...states.slice(1)].filter((count) => count.count);
}

interface DockHeaderProps {
  items: readonly BackgroundWorkItem[];
  desktop: boolean;
  folded: boolean;
  hasBody: boolean;
  backgroundActivity: number;
  openAll: (event?: React.MouseEvent<HTMLElement>) => void;
  toggleFold: () => void;
  now: number;
  acknowledgeAll?: (() => void) | undefined;
  older: readonly BackgroundWorkItem[];
  commands: number;
  historyExpanded: boolean;
  commandsExpanded: boolean;
  toggleHistory: () => void;
  toggleCommands: () => void;
}

export function DockHeader({
  items,
  desktop,
  folded,
  hasBody,
  backgroundActivity,
  openAll,
  toggleFold,
  now,
  acknowledgeAll,
  older,
  commands,
  historyExpanded,
  commandsExpanded,
  toggleHistory,
  toggleCommands,
}: DockHeaderProps): React.JSX.Element {
  const metrics = dockMetrics(items, desktop);
  const longest = items
    .filter(
      (item) =>
        item.status === "running" && item.startedAtMs !== undefined && item.kind !== "command",
    )
    .reduce<BackgroundWorkItem | undefined>(
      (oldest, item) => (!oldest || item.startedAtMs! < oldest.startedAtMs! ? item : oldest),
      undefined,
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
          [`@container (max-width: ${(desktop ? 250 : 235) / UI_DEFAULT_ROOT_PX}rem)`]: {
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
          {
            <DockBadges
              {...{
                items,
                desktop,
                backgroundActivity,
                older,
                commands,
                historyExpanded,
                commandsExpanded,
                toggleHistory,
                toggleCommands,
              }}
            />
          }
        </HintTooltip>
      ) : (
        <DockBadges
          {...{
            items,
            desktop,
            backgroundActivity,
            older,
            commands,
            historyExpanded,
            commandsExpanded,
            toggleHistory,
            toggleCommands,
          }}
        />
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
      {desktop && (
        <Text
          role="micro"
          tone="muted"
          sx={{
            whiteSpace: "nowrap",
            display: "none",
            "[data-background-work-dock]:focus-within &": { display: "inline" },
            "@container (max-width: 68rem)": { display: "none !important" },
          }}
        >
          j/k · l/h · o · L · x · za
        </Text>
      )}
      {desktop && acknowledgeAll && (
        <ButtonBase
          data-background-dock-ack-all
          onClick={acknowledgeAll}
          sx={{
            fontSize: "0.75rem",
            whiteSpace: "nowrap",
            display: "none",
            "[data-background-work-dock]:focus-within &": { display: "inline-flex" },
          }}
        >
          A · Ack all
        </ButtonBase>
      )}
      <DockHeaderActions
        desktop={desktop}
        folded={folded}
        empty={!hasBody}
        openAll={openAll}
        toggle={toggleFold}
      />
    </Box>
  );
}

function DockBadges({
  items,
  desktop,
  backgroundActivity,
  older,
  commands,
  historyExpanded,
  commandsExpanded,
  toggleHistory,
  toggleCommands,
}: Pick<
  DockHeaderProps,
  | "items"
  | "desktop"
  | "backgroundActivity"
  | "older"
  | "commands"
  | "historyExpanded"
  | "commandsExpanded"
  | "toggleHistory"
  | "toggleCommands"
>) {
  const metrics = dockMetrics(items, desktop);
  return (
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
      {metrics
        .filter((metric) => !desktop || !["done", "failed", "command"].includes(metric.id))
        .map((metric) => (
          <MicroBadge
            key={metric.id}
            id={metric.id}
            label={`${metric.count} ${metric.tier && metric.tier && metric.count === 1 ? metric.label.replace(/s$/, "") : metric.label}`}
            count={
              ((metric.tier && metric.id !== "running") || metric.id === "needs_you") && desktop
                ? `${metric.count} ${metric.tier && metric.count === 1 ? metric.label.replace(/s$/, "") : metric.label}`
                : metric.count
            }
            tone={metric.tone}
            icon={
              !desktop && metric.id === "call" ? (
                <CallSplitOutlined />
              ) : !desktop && metric.id === "automation" ? (
                <ScheduleOutlined />
              ) : metric.tier && metric.id !== "command" ? (
                <LoadingMark size={9.5} tone="neutral" label="Background tasks active" />
              ) : (
                metric.glyph
              )
            }
            tooltip={false}
          />
        ))}
      {desktop && older.length > 0 && (
        <ButtonBase
          data-background-dock-summary="history"
          data-desktop-transcript-stop="background"
          aria-expanded={historyExpanded}
          onClick={toggleHistory}
          sx={{ whiteSpace: "nowrap", px: uiSize(4) }}
        >
          <Text role="micro" tabular>
            ✓{older.filter((item) => item.status === "done").length} ·{" "}
            {older.filter((item) => item.status === "failed").length}✕ {historyExpanded ? "▾" : "▸"}
          </Text>
        </ButtonBase>
      )}
      {desktop && commands > 0 && (
        <ButtonBase
          data-background-dock-summary="commands"
          data-desktop-transcript-stop="background"
          aria-expanded={commandsExpanded}
          onClick={toggleCommands}
          sx={{ whiteSpace: "nowrap", px: uiSize(4) }}
        >
          <Text role="micro" tabular>
            ⌘{commands} {commands === 1 ? "cmd" : "cmds"} {commandsExpanded ? "▾" : "▸"}
          </Text>
        </ButtonBase>
      )}
      {backgroundActivity > 0 && items.every(isTerminalWork) && (
        <MicroBadge
          id="activity"
          label="Unlisted background activity"
          tone="neutral"
          icon={<LoadingMark size={9.5} tone="neutral" label="Background tasks active" />}
          count={backgroundActivity}
          tooltip={false}
        />
      )}
    </Box>
  );
}

function DockHeaderActions({
  desktop,
  folded,
  empty,
  openAll,
  toggle,
}: {
  desktop: boolean;
  folded: boolean;
  empty: boolean;
  openAll: (event?: React.MouseEvent<HTMLElement>) => void;
  toggle: () => void;
}) {
  const foldLabel = folded ? "Expand background work" : "Fold background work";
  const icon = folded ? <ExpandMore /> : <ExpandLess />;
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
        aria-label="Open all background work"
        sx={{ minHeight: 44, minWidth: 44, px: 1, flexShrink: 0 }}
        onClick={openAll}
      >
        <ListAltOutlined
          sx={{
            fontSize: "1.25rem",
            display: "none",
            [`@container (max-width: ${300 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "block" },
          }}
        />
        <Text
          role="micro"
          sx={{
            whiteSpace: "nowrap",
            [`@container (max-width: ${300 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "none" },
          }}
        >
          Open all
        </Text>
      </ButtonBase>
    </>
  );
}
