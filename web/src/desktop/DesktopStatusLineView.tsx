import {
  CloseRounded,
  HelpOutline,
  InsightsOutlined,
  KeyboardOutlined,
  NotificationsActiveOutlined,
  Refresh,
  TerminalOutlined,
} from "@mui/icons-material";
import { Box, ButtonBase, Stack, Tooltip } from "@mui/material";
import { ChromeBar, StatusSegment } from "../ui/workbench/ChromeBar";
import { useDesktopLeaderOptional } from "./commands/leaderContext";
import { QuotaStrip, type QuotaAccountReading } from "../ui/workbench/QuotaStrip";
import {
  ChromeAction,
  Keycap,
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
        // Hints yield space; the connection segment on the right must not.
        overflowX: "auto",
        overflowY: "hidden",
        scrollbarWidth: "none",
        maxWidth: "100%",
        color: "text.disabled",
        "@media (max-width: 640px)": { display: "none" },
      }}
    >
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
              quiet
              availability={hint.availability ?? "available"}
            />
            <Box component="span" sx={{ fontSize: UI_TYPE.xs, whiteSpace: "nowrap" }}>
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
  modeColor: string;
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
  status?: Status | undefined;
  syncLabel: string;
  syncColor: string;
  syncTooltip: string;
  syncLive: boolean;
  syncPhase?: SyncPhase | undefined;
  onRetrySync?: (() => void) | undefined;
  onOpenCommands?: (() => void) | undefined;
  onOpenShortcuts?: (() => void) | undefined;
}

function StatusLineModeBadge({
  modeLabel,
  modeColor,
  modeTooltip,
}: Pick<DesktopStatusLineViewProps, "modeLabel" | "modeColor" | "modeTooltip">) {
  const tokens = useUiTokens();
  const tone =
    modeLabel === "INSERT"
      ? "success"
      : modeLabel === "NORMAL"
        ? "neutral"
        : modeLabel.startsWith("VISUAL")
          ? "warning"
          : "accent";
  const palette = tokens.tones[tone];
  return (
    <Tooltip title={modeTooltip}>
      <Box
        component="span"
        data-desktop-mode-badge
        sx={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          height: uiSize(20),
          minWidth: uiSize(62),
          px: uiSize(5),
          borderRadius: `${UI_RADIUS.inset}px`,
          bgcolor: palette.bg,
          border: `1px solid ${palette.border}`,
          color: tone === "accent" ? modeColor : palette.fg,
          boxSizing: "border-box",
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.sm,
          fontWeight: UI_WEIGHT.strong,
          whiteSpace: "nowrap",
        }}
      >
        {modeLabel}
      </Box>
    </Tooltip>
  );
}

function StatusLineStageSegments({ reading }: { reading: StatusLineStageReading }) {
  const tokens = useUiTokens();
  return (
    <>
      {reading.prompt && (
        <StatusLineSegment
          label={
            <Box
              component="span"
              sx={{ maxWidth: uiSize(220), overflow: "hidden", textOverflow: "ellipsis" }}
            >
              {reading.prompt.label}
            </Box>
          }
          tooltip={reading.prompt.label}
          color={tokens.tones[reading.prompt.warning ? "warning" : "info"].fg}
          mono
        />
      )}
      {reading.layoutLabel && <StatusLineSegment label={reading.layoutLabel} mono />}
    </>
  );
}

function StatusLineAnswer({ attention }: { attention: StatusLineStageReading["attention"] }) {
  // Keep an existing slot when nothing is waiting. Attention must not shift
  // quota or the connection/command controls sideways when a request arrives.
  return (
    <Box
      data-desktop-answer-slot
      sx={{ width: uiSize(94), flexShrink: 0, display: "flex", justifyContent: "flex-end" }}
    >
      {attention.count > 0 &&
        (attention.onAnswer ? (
          <ChromeAction
            icon={<NotificationsActiveOutlined />}
            label={`Answer ${attention.targetLabel ?? "waiting request"} (${attention.count} waiting)`}
            text="Answer"
            shortcut="␣A"
            onClick={attention.onAnswer}
          />
        ) : (
          <StatusSegment label={`${attention.count} waiting`} tone="warning" />
        ))}
    </Box>
  );
}

/** A fixed-size sync instrument: it may change copy, tone and action, never
 * the space claimed from its neighbors or the height of the workspace. */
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
  const action = fenced ? onReload : !syncLive ? onRetrySync : undefined;
  const disconnected = fenced || syncPhase === "offline" || syncPhase === "unreachable";
  return (
    <Stack
      data-desktop-sync-slot
      direction="row"
      alignItems="center"
      gap={uiSize(4)}
      sx={{
        width: uiSize(194),
        height: uiSize(26),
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
          sx={{ flex: 1, minWidth: 0, fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.sm }}
        >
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
        </Stack>
      </Tooltip>
      {action && (
        <Box
          data-desktop-sync-retry={fenced ? undefined : true}
          sx={{ display: "flex", flexShrink: 0 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) action();
          }}
        >
          <ChromeAction
            label={fenced ? "Reload to reconnect" : "Retry sync"}
            text={fenced ? "Reload" : "Retry"}
            icon={<Refresh />}
            shortcut={fenced ? (desktopShortcutCaps("Mod+R")[0] ?? "⌘R") : "␣."}
            onClick={action}
          />
        </Box>
      )}
    </Stack>
  );
}

function StatusLineCommands({
  onOpenCommands,
  onOpenShortcuts,
}: Pick<DesktopStatusLineViewProps, "onOpenCommands" | "onOpenShortcuts">) {
  const leader = useDesktopLeaderOptional();
  return (
    <Stack direction="row" alignItems="center" sx={{ flexShrink: 0 }}>
      <StatusLineSegment
        label={
          <Stack direction="row" gap={uiSize(4)} alignItems="center">
            <KeyboardOutlined sx={{ fontSize: UI_ICON.sm }} />
            <DesktopKeycap keyLabel="␣" quiet />
          </Stack>
        }
        tooltip="Open the Desktop leader"
        onClick={leader ? () => leader.open() : onOpenCommands}
      />
      <StatusLineSegment
        label={
          <Stack direction="row" gap={uiSize(4)} alignItems="center">
            <TerminalOutlined sx={{ fontSize: UI_ICON.sm }} />
            <DesktopShortcut shortcut={DESKTOP_SHORTCUTS.commands} quiet compact />
          </Stack>
        }
        tooltip="Open the Desktop command palette"
        onClick={onOpenCommands}
      />
      <StatusLineSegment
        label={
          <Stack direction="row" gap={uiSize(4)} alignItems="center">
            <HelpOutline sx={{ fontSize: UI_ICON.sm }} />
            <DesktopShortcut shortcut={DESKTOP_SHORTCUTS.shortcuts} quiet compact />
          </Stack>
        }
        tooltip={`Open the Desktop keyboard shortcut guide (${DESKTOP_SHORTCUTS.shortcuts})`}
        onClick={onOpenShortcuts}
      />
    </Stack>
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
        minWidth: uiSize(42),
        flexShrink: 1,
        overflow: "hidden",
      }}
    >
      {quota && quota.length > 0 ? (
        <QuotaStrip
          accounts={quota}
          density="compact"
          frameless
          shortcut="␣TU"
          onInspect={onOpenUsage}
          sx={{ minWidth: 0, flexShrink: 1 }}
        />
      ) : (
        <StatusLineSegment
          label={
            <Stack direction="row" gap={uiSize(4)} alignItems="center">
              {quotaLoading ? (
                <LoadingMark size="sm" decorative />
              ) : (
                <InsightsOutlined sx={{ fontSize: UI_ICON.sm }} />
              )}
              <Keycap keys="␣TU" size="xs" />
            </Stack>
          }
          tooltip={quotaLoading ? "Loading usage… · Open usage limits" : "Open usage limits"}
          onClick={onOpenUsage}
        />
      )}
    </Box>
  );
}

function StatusLineContext({
  paneLabel,
  stageReading,
  regionSegment,
  regionTooltip,
  bufferBadge,
  imeBadge,
  macro,
  status,
}: Pick<
  DesktopStatusLineViewProps,
  | "paneLabel"
  | "stageReading"
  | "regionSegment"
  | "regionTooltip"
  | "bufferBadge"
  | "imeBadge"
  | "macro"
  | "status"
>) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      sx={{ minWidth: 0, overflowX: "auto", overflowY: "hidden", scrollbarWidth: "none" }}
    >
      <StatusLineSegment label={paneLabel} tooltip="Focused workspace pane" mono />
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
      {status && <StatusLineSegment label={status.toUpperCase()} tooltip="Session status" mono />}
    </Stack>
  );
}

/** Single-line Desktop bottom status bar. Context and quota may yield
 * detail in tight widths; the fixed sync and Answer slots do not reflow. */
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
          px: uiSize(6),
          gap: uiSize(4),
          overflowX: "auto",
          overflowY: "hidden",
          scrollbarWidth: "none",
          // Protect the mode badge and the trailing fixed controls. Context
          // scrolls inside its rail and QuotaStrip folds its own readings.
          "& > :first-child": { flex: "0 1 auto", minWidth: uiSize(116), gap: uiSize(4) },
          "& > :nth-child(2)": { flex: "1 1 0", justifyContent: "flex-start" },
          "& > :last-child": { flex: "0 1 auto", minWidth: "min-content", gap: uiSize(4) },
        }}
        leading={
          <>
            <StatusLineModeBadge {...props} />
            <StatusLineContext {...props} />
          </>
        }
        center={
          <StatusLineHints hints={props.hints} allHighPriority={props.allHighPriority ?? false} />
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
