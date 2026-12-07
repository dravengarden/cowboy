import {
  CloseRounded,
  InsightsOutlined,
  KeyboardOutlined,
  NotificationsActiveOutlined,
  Refresh,
} from "@mui/icons-material";
import { Box, ButtonBase, Stack, Tooltip } from "@mui/material";
import { ChromeBar, StatusSegment } from "../ui/workbench/ChromeBar";
import { useDesktopLeaderOptional } from "./commands/leaderContext";
import { QuotaStrip, type QuotaAccountReading } from "../ui/workbench/QuotaStrip";
import {
  ChromeAction,
  LoadingMark,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
  useUiTokens,
} from "../ui";
import { cssTint, tokenVar } from "../ui/themes/variables";
import type { Status } from "../protocol";
import type { SyncPhase } from "../syncStatus";
import { DesktopKeycap, DesktopShortcut, desktopShortcutCaps } from "./commands/DesktopKeycap";
import type { ShortcutAvailability } from "./commands/shortcutAvailability";
import { DESKTOP_SHORTCUTS } from "./commands/workspaceShortcuts";

export interface StatusLineHint {
  keys: string;
  label: string;
  priority?: "high";
  availability?: ShortcutAvailability;
}

export function StatusLineSegment({
  label,
  tooltip,
  color = "text.secondary",
  mono = false,
  onClick,
}: {
  label: React.ReactNode;
  tooltip?: string | undefined;
  color?: string | undefined;
  mono?: boolean | undefined;
  onClick?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const sx = {
    height: uiSize(24),
    px: uiSize(4),
    color,
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    fontSize: UI_TYPE.sm,
    fontWeight: UI_WEIGHT.medium,
    letterSpacing: "0.01em",
    lineHeight: 1,
    whiteSpace: "nowrap",
    fontFamily: mono ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
  } as const;
  const body = onClick ? (
    <ButtonBase
      disableRipple
      tabIndex={-1}
      aria-label={tooltip}
      onClick={onClick}
      sx={{
        ...sx,
        borderRadius: `${UI_RADIUS.inset}px`,
        "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
      }}
    >
      {label}
    </ButtonBase>
  ) : (
    <Box component="span" sx={sx}>
      {label}
    </Box>
  );
  return tooltip ? <Tooltip title={tooltip}>{body}</Tooltip> : body;
}

export function StatusLineHints({
  hints,
  allHighPriority,
}: {
  hints: readonly StatusLineHint[];
  allHighPriority: boolean;
}): React.JSX.Element | null {
  const tokens = useUiTokens();
  if (hints.length === 0) return null;
  return (
    <Stack
      direction="row"
      gap={uiSize(10)}
      alignItems="center"
      aria-label="Focused region shortcuts"
      data-shortcut-reference
      sx={{
        minWidth: 0,
        // Hints yield space; the telemetry and sync cluster on the right must not.
        overflowX: "auto",
        overflowY: "hidden",
        scrollbarWidth: "none",
        maxWidth: "100%",
        color: tokens.text.muted,
        "@media (max-width: 640px)": { display: "none" },
      }}
    >
      <Box
        component="span"
        aria-hidden
        sx={{
          width: "1px",
          height: uiSize(12),
          bgcolor: tokens.border.subtle,
          flexShrink: 0,
          ml: uiSize(2),
          mr: uiSize(-2),
          "@media (max-width: 1180px)": allHighPriority ? undefined : { display: "none" },
        }}
      />
      {hints.map((hint) => {
        const highPriority = allHighPriority || hint.priority === "high";
        return (
          <Stack
            key={`${hint.keys}-${hint.label}`}
            direction="row"
            gap={uiSize(4)}
            alignItems="center"
            data-status-hint-priority={highPriority ? "high" : "normal"}
            sx={
              highPriority
                ? { flexShrink: 0 }
                : {
                    flexShrink: 0,
                    "@media (max-width: 1180px)": { display: "none" },
                  }
            }
          >
            <DesktopShortcut
              shortcut={hint.keys}
              compact
              quiet
              availability={hint.availability ?? "available"}
            />
            <Box component="span" sx={{ fontSize: UI_TYPE.xs, lineHeight: 1, whiteSpace: "nowrap" }}>
              {hint.label}
            </Box>
          </Stack>
        );
      })}
    </Stack>
  );
}

export interface StatusLineStageReading {
  layoutLabel?: string | undefined;
  prompt?: { label: string; warning: boolean } | undefined;
  attention: {
    count: number;
    targetLabel?: string | undefined;
    onAnswer?: (() => void) | undefined;
  };
}

export interface DesktopStatusLineViewProps {
  quota?: readonly QuotaAccountReading[];
  quotaLoading?: boolean;
  onOpenUsage?: () => void;
  fenced?: boolean | undefined;
  onReload?: (() => void) | undefined;
  modeLabel: string;
  /** Legacy embedding prop; the badge's tone is derived from modeLabel. */
  modeColor?: string;
  modeTooltip: string;
  paneLabel: string;
  stageReading?: StatusLineStageReading | undefined;
  regionSegment?: string | null;
  regionTooltip?: string;
  bufferBadge?: { label: string; color: string; tooltip: string } | null;
  imeBadge?: { label: string; color: string; tooltip: string } | null;
  macro?: { register: string; stop: () => void } | null;
  hints: readonly StatusLineHint[];
  allHighPriority?: boolean;
  /** Session lifecycle is shown in the tab and Prompt header, not here. */
  status?: Status | undefined;
  syncLabel: string;
  syncColor: string;
  syncTooltip: string;
  syncLive: boolean;
  syncPhase?: SyncPhase | undefined;
  onRetrySync?: (() => void) | undefined;
  onOpenCommands?: (() => void) | undefined;
  /** Legacy embedding prop; the shortcut guide is reached through Commands or its chord. */
  onOpenShortcuts?: (() => void) | undefined;
}

function StatusLineModeBadge({
  modeLabel,
  modeTooltip,
}: Pick<DesktopStatusLineViewProps, "modeLabel" | "modeTooltip">) {
  const tone =
    modeLabel === "INSERT"
      ? "success"
      : modeLabel === "RESIZE" || modeLabel === "CAPTURE" || modeLabel.startsWith("VISUAL")
        ? "warning"
        : "accent";
  return (
    <Tooltip title={modeTooltip}>
      <Box component="span" data-desktop-mode-badge sx={{ display: "inline-flex", flexShrink: 0 }}>
        <StatusSegment label={modeLabel} tone={tone} solid />
      </Box>
    </Tooltip>
  );
}

function StatusLineStageSegments({ reading }: { reading: StatusLineStageReading }) {
  return (
    <>
      {reading.prompt && (
        <Tooltip title={reading.prompt.label}>
          <Box
            component="span"
            sx={{
              display: "inline-flex",
              maxWidth: uiSize(220),
              flexShrink: 0,
              "& > span": { minWidth: 0 },
              "& > span > span": { overflow: "hidden", textOverflow: "ellipsis" },
            }}
          >
            <StatusSegment
              label={reading.prompt.label}
              tone={reading.prompt.warning ? "warning" : "info"}
            />
          </Box>
        </Tooltip>
      )}
      {reading.layoutLabel && (
        <StatusSegment
          label={reading.layoutLabel}
          tone={reading.layoutLabel.startsWith("ZOOM:") ? "warning" : "neutral"}
        />
      )}
    </>
  );
}

function StatusLineAnswer({ attention }: { attention: StatusLineStageReading["attention"] }) {
  if (attention.count === 0) return null;
  // The sync and leader instruments stay at the right edge. Quota can use
  // the room for Answer until there is actually something to answer.
  return (
    <Box data-desktop-answer-slot sx={{ flexShrink: 0, display: "flex", alignItems: "center" }}>
      {attention.onAnswer ? (
        <ChromeAction
          icon={<NotificationsActiveOutlined />}
          label={`Answer ${attention.targetLabel ?? "waiting request"} (${attention.count} waiting)`}
          text="Answer"
          shortcut="␣A"
          onClick={attention.onAnswer}
        />
      ) : (
        <StatusSegment label={`${attention.count} waiting`} tone="warning" />
      )}
    </Box>
  );
}

/** Compact in-place sync instrument: sits snugly beside the leader chip while
 * LIVE, and expands leftward into the bar's free space for Reconnecting/Retry
 * without shifting workspace panes or the trailing leader anchor. */
function StatusLineSyncSlot({
  fenced,
  onReload,
  syncLabel,
  syncColor,
  syncTooltip,
  syncLive,
  syncPhase,
  onRetrySync,
}: Pick<
  DesktopStatusLineViewProps,
  | "fenced"
  | "onReload"
  | "syncLabel"
  | "syncColor"
  | "syncTooltip"
  | "syncLive"
  | "syncPhase"
  | "onRetrySync"
>) {
  const reload = fenced ? onReload : undefined;
  const retry = !fenced && !syncLive ? onRetrySync : undefined;
  const disconnected = fenced || syncPhase === "offline" || syncPhase === "unreachable";
  return (
    <Stack
      data-desktop-sync-slot
      direction="row"
      alignItems="center"
      gap={uiSize(5)}
      sx={{
        height: uiSize(24),
        flexShrink: 0,
        px: uiSize(4),
        boxSizing: "border-box",
        color: syncColor,
        transition: `color ${UI_MOTION.instant}`,
      }}
    >
      <Tooltip title={`${syncLabel} · ${syncTooltip}`}>
        <Stack
          role="status"
          aria-live="polite"
          direction="row"
          alignItems="center"
          gap={uiSize(5)}
          sx={{
            flex: "0 1 auto",
            minWidth: 0,
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.sm,
          }}
        >
          {reload ? (
            <ChromeAction
              label="Reload to reconnect"
              text="Reload"
              icon={<CloseRounded sx={{ color: syncColor }} />}
              shortcut={desktopShortcutCaps("Mod+R")[0] ?? "⌘R"}
              onClick={reload}
            />
          ) : (
            <>
              {disconnected ? (
                <CloseRounded aria-hidden sx={{ fontSize: UI_ICON.xs, flexShrink: 0 }} />
              ) : (
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    width: uiSize(7),
                    height: uiSize(7),
                    borderRadius: "50%",
                    bgcolor: syncLive ? "currentColor" : "transparent",
                    border: "1px solid currentColor",
                    boxSizing: "border-box",
                    flexShrink: 0,
                  }}
                />
              )}
              <Box
                component="span"
                sx={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
              >
                {syncLabel}
              </Box>
            </>
          )}
        </Stack>
      </Tooltip>
      {retry && (
        <Box
          data-desktop-sync-retry
          sx={{ display: "flex", flexShrink: 0 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) retry();
          }}
        >
          <ChromeAction
            label="Retry sync"
            text="Retry"
            icon={<Refresh />}
            shortcut="␣."
            onClick={retry}
          />
        </Box>
      )}
    </Stack>
  );
}

function StatusLineCommands({
  onOpenCommands,
}: Pick<DesktopStatusLineViewProps, "onOpenCommands">) {
  const leader = useDesktopLeaderOptional();
  const commands = desktopShortcutCaps(DESKTOP_SHORTCUTS.commands).join(" ");
  const shortcuts = desktopShortcutCaps(DESKTOP_SHORTCUTS.shortcuts).join(" ");
  return (
    <ChromeAction
      label={`Open the Desktop leader · Commands ${commands} (Open the Desktop command palette) · Shortcuts ${shortcuts} (Open the Desktop keyboard shortcut guide)`}
      icon={<KeyboardOutlined />}
      shortcut="␣"
      active={leader?.armed}
      disabled={!leader && !onOpenCommands}
      onClick={leader ? () => leader.open() : () => onOpenCommands?.()}
    />
  );
}

function StatusLineQuota({
  quota,
  quotaLoading,
  onOpenUsage,
}: Pick<DesktopStatusLineViewProps, "quota" | "quotaLoading" | "onOpenUsage">) {
  if (!quota?.length && !quotaLoading && !onOpenUsage) return null;
  return (
    <Box
      component="span"
      data-desktop-topbar-action="usage"
      data-desktop-quota
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "flex-end",
        // Claim full natural width ahead of yield-first center hints, while
        // still shrinking down to the folded floor (`82px`) before clipping.
        flex: "0 1 auto",
        minWidth: quota?.length ? uiSize(82) : 0,
      }}
    >
      {quota && quota.length > 0 ? (
        <QuotaStrip accounts={quota} density="compact" shortcut="␣TU" onInspect={onOpenUsage} />
      ) : (
        <ChromeAction
          icon={quotaLoading ? <LoadingMark size="sm" decorative /> : <InsightsOutlined />}
          label={quotaLoading ? "Loading usage… · Open usage limits" : "Open usage limits"}
          shortcut="␣TU"
          onClick={() => onOpenUsage?.()}
          disabled={!onOpenUsage}
        />
      )}
    </Box>
  );
}

function StatusLinePane({
  paneLabel,
  hints,
  allHighPriority,
}: Pick<DesktopStatusLineViewProps, "paneLabel" | "hints" | "allHighPriority">) {
  // Also surface residual region shortcuts on hover so they stay discoverable
  // when the center hint slot yields to 0px on tight windows.
  const ordered = allHighPriority
    ? hints
    : [
        ...hints.filter((hint) => hint.priority === "high"),
        ...hints.filter((hint) => hint.priority !== "high"),
      ];
  const title = [
    "Focused workspace pane",
    ...ordered.map((hint) => `${hint.label}: ${desktopShortcutCaps(hint.keys).join(" → ")}`),
  ].join("\n");
  return (
    <Tooltip
      title={
        <Box component="span" sx={{ whiteSpace: "pre-line" }}>
          {title}
        </Box>
      }
    >
      <Box component="span" sx={{ display: "inline-flex", flexShrink: 0 }}>
        <StatusSegment label={paneLabel} />
      </Box>
    </Tooltip>
  );
}

function StatusLineContext({
  paneLabel,
  hints,
  allHighPriority,
  stageReading,
  regionSegment,
  regionTooltip,
  bufferBadge,
  imeBadge,
  macro,
}: Pick<
  DesktopStatusLineViewProps,
  | "paneLabel"
  | "hints"
  | "allHighPriority"
  | "stageReading"
  | "regionSegment"
  | "regionTooltip"
  | "bufferBadge"
  | "imeBadge"
  | "macro"
>) {
  return (
    <Stack
      direction="row"
      gap={uiSize(6)}
      alignItems="center"
      sx={{ minWidth: 0, overflowX: "auto", overflowY: "hidden", scrollbarWidth: "none" }}
    >
      <StatusLinePane
        paneLabel={paneLabel}
        hints={hints}
        allHighPriority={allHighPriority ?? false}
      />
      {stageReading && <StatusLineStageSegments reading={stageReading} />}
      {regionSegment && <StatusLineSegment label={regionSegment} tooltip={regionTooltip} mono />}
      {bufferBadge && (
        <StatusLineSegment
          label={bufferBadge.label}
          color={bufferBadge.color}
          tooltip={bufferBadge.tooltip}
          mono
        />
      )}
      {imeBadge && (
        <StatusLineSegment
          label={imeBadge.label}
          color={imeBadge.color}
          tooltip={imeBadge.tooltip}
          mono
        />
      )}
      {macro && (
        <StatusLineSegment
          label={
            <Stack direction="row" gap={uiSize(5)} alignItems="center">
              <Box
                component="span"
                sx={{
                  width: uiSize(6),
                  height: uiSize(6),
                  borderRadius: "50%",
                  bgcolor: "error.main",
                  boxShadow: `0 0 0 3px ${cssTint(tokenVar("status.error.solid"), 0.12)}`,
                }}
              />
              <Box component="span">REC @{macro.register}</Box>
              <DesktopKeycap keyLabel="Q" quiet />
              <Box component="span" sx={{ color: "text.secondary" }}>
                Stop
              </Box>
            </Stack>
          }
          color="error.main"
          tooltip={`Recording Vim macro into register ${macro.register}. Press Q or click to stop.`}
          mono
          onClick={macro.stop}
        />
      )}
    </Stack>
  );
}

/** Single-line Desktop bottom status bar. Context and quota may yield
 * detail in tight widths; the fixed sync slot never reflows its neighbors. */
export function DesktopStatusLineView(props: DesktopStatusLineViewProps): React.JSX.Element {
  return (
    <Box
      component="footer"
      data-desktop-status-line
      aria-label="Desktop status line"
      sx={{ order: 2, position: "relative", zIndex: 2, minWidth: 0 }}
    >
      <ChromeBar
        edge="bottom"
        height={28}
        yieldSide="trailing"
        sx={{
          overflowX: "auto",
          overflowY: "hidden",
          scrollbarWidth: "none",
          // Single-Home Shortcut Hint priority: leading mode/context and
          // trailing quota/sync claim natural width first; residual center
          // hints (`flex: 1` = `1 1 0%`) fill only leftover room and yield to
          // 0px before QuotaStrip folds.
          "& > :first-child": { flex: "0 1 auto", minWidth: uiSize(116) },
          "& > :last-child": {
            flex: "0 1 auto",
            minWidth: 0,
            overflow: "visible",
          },
        }}
        leading={
          <>
            <StatusLineModeBadge {...props} />
            <StatusLineContext {...props} />
          </>
        }
        center={
          props.hints.length > 0 ? (
            <Box
              data-desktop-status-hints-slot
              data-ui-yield-first={props.allHighPriority ? undefined : "true"}
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-start",
                minWidth: 0,
                width: "100%",
                overflow: "hidden",
              }}
            >
              <StatusLineHints
                hints={props.hints}
                allHighPriority={props.allHighPriority ?? false}
              />
            </Box>
          ) : undefined
        }
        trailing={
          <>
            <StatusLineQuota {...props} />
            {props.stageReading && <StatusLineAnswer attention={props.stageReading.attention} />}
            <StatusLineSyncSlot {...props} />
            <StatusLineCommands {...props} />
          </>
        }
      />
    </Box>
  );
}
