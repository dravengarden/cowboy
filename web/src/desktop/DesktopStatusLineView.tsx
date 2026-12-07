import { ChromeBar } from "../ui/workbench/ChromeBar";
import { useDesktopLeaderOptional } from "./commands/leaderContext";
import { QuotaStrip, type QuotaAccountReading } from "../ui/workbench/QuotaStrip";
import { Keycap } from "../ui/primitives/Keycap";
import { UI_FONT_FAMILY, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";
import { cssTint, tokenVar } from "../ui/themes/variables";
import { Box, ButtonBase, Divider, Stack, Tooltip } from "@mui/material";
import type { Status } from "../protocol";
import { DesktopKeycap, DesktopShortcut } from "./commands/DesktopKeycap";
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
  const sx = {
    height: uiSize(28),
    px: uiSize(7),
    color,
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
      onClick={onClick}
      sx={{
        ...sx,
        "&:hover": { bgcolor: "action.hover", color: "text.primary" },
      }}
    >
      {label}
    </ButtonBase>
  ) : (
    <Box component="span" sx={{ ...sx, display: "inline-flex", alignItems: "center" }}>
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
      spacing={1.25}
      alignItems="center"
      aria-label="Focused region shortcuts"
      data-shortcut-reference
      sx={{
        ml: 0.75,
        mr: 1,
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
            spacing={0.5}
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
  onRetrySync?: (() => void) | undefined;
  onOpenCommands?: (() => void) | undefined;
  onOpenShortcuts?: (() => void) | undefined;
}

function StatusLineTrailingSegments({
  fenced,
  onReload,
  status,
  syncLabel,
  syncColor,
  syncTooltip,
  syncLive,
  onRetrySync,
  onOpenCommands,
  onOpenShortcuts,
}: Pick<
  DesktopStatusLineViewProps,
  | "fenced"
  | "onReload"
  | "status"
  | "syncLabel"
  | "syncColor"
  | "syncTooltip"
  | "syncLive"
  | "onRetrySync"
  | "onOpenCommands"
  | "onOpenShortcuts"
>): React.JSX.Element {
  const leader = useDesktopLeaderOptional();
  return (
    <Stack
      direction="row"
      alignItems="center"
      divider={<Divider orientation="vertical" flexItem />}
      sx={{ flexShrink: 0 }}
    >
      {status && <StatusLineSegment label={status.toUpperCase()} tooltip="Session status" mono />}
      <StatusLineSegment
        label={
          <Stack
            direction="row"
            spacing={0.6}
            alignItems="center"
            data-desktop-sync-retry={syncLive || fenced ? undefined : true}
          >
            <Box
              component="span"
              aria-hidden
              sx={{
                width: uiSize(6),
                height: uiSize(6),
                borderRadius: "50%",
                bgcolor: "currentColor",
                flexShrink: 0,
              }}
            />
            <Box component="span">{syncLabel.toUpperCase()}</Box>
            {!syncLive && (
              <DesktopShortcut shortcut={fenced ? "Mod+R" : DESKTOP_SHORTCUTS.reconnect} quiet />
            )}
          </Stack>
        }
        color={syncColor}
        tooltip={syncTooltip}
        mono
        {...(fenced
          ? { onClick: onReload }
          : syncLive || !onRetrySync
            ? {}
            : { onClick: onRetrySync })}
      />
      <StatusLineSegment
        label={
          <Stack direction="row" spacing={0.55} alignItems="center">
            <Box component="span">⌨</Box>
            <DesktopKeycap keyLabel="␣" quiet />
          </Stack>
        }
        tooltip="Open the Desktop leader"
        onClick={leader ? () => leader.open() : onOpenCommands}
      />
      <StatusLineSegment
        label={
          <Stack direction="row" spacing={0.55} alignItems="center">
            <DesktopShortcut shortcut={DESKTOP_SHORTCUTS.commands} quiet />
            <Box component="span">Commands</Box>
          </Stack>
        }
        tooltip="Open the Desktop command palette"
        onClick={onOpenCommands}
      />
      <StatusLineSegment
        label={
          <Stack direction="row" spacing={0.55} alignItems="center">
            <DesktopShortcut shortcut={DESKTOP_SHORTCUTS.shortcuts} quiet />
            <Box component="span">Shortcuts</Box>
          </Stack>
        }
        tooltip={`Open the Desktop keyboard shortcut guide (${DESKTOP_SHORTCUTS.shortcuts})`}
        onClick={onOpenShortcuts}
      />
    </Stack>
  );
}

/** Pure presentational Desktop bottom status bar (mode, pane, context hints, sync, commands). */
export function DesktopStatusLineView({
  quota,
  quotaLoading,
  onOpenUsage,
  modeLabel,
  modeColor,
  modeTooltip,
  paneLabel,
  regionSegment,
  regionTooltip,
  bufferBadge,
  imeBadge,
  macro,
  hints,
  allHighPriority = false,
  fenced,
  onReload,
  status,
  syncLabel,
  syncColor,
  syncTooltip,
  syncLive,
  onRetrySync,
  onOpenCommands,
  onOpenShortcuts,
}: DesktopStatusLineViewProps): React.JSX.Element {
  return (
    <Box
      component="footer"
      data-desktop-status-line
      aria-label="Desktop status line"
      sx={{ order: 2, position: "relative", zIndex: 2, minWidth: 0 }}
    >
      <ChromeBar
        edge="bottom"
        height={29}
        yieldSide="trailing"
        leading={
          <Stack
            direction="row"
            alignItems="center"
            divider={<Divider orientation="vertical" flexItem />}
          >
            <StatusLineSegment label={modeLabel} color={modeColor} tooltip={modeTooltip} mono />
            <StatusLineSegment label={paneLabel} tooltip="Focused workspace pane" mono />
            {regionSegment && (
              <StatusLineSegment label={regionSegment} tooltip={regionTooltip} mono />
            )}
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
                  <Stack direction="row" spacing={0.6} alignItems="center">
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
        }
        center={<StatusLineHints hints={hints} allHighPriority={allHighPriority} />}
        trailing={
          <>
            {quota && quota.length > 0 ? (
              <Box
                component="span"
                data-desktop-topbar-action="usage"
                data-desktop-quota
                sx={{ display: "inline-flex", alignItems: "center", minWidth: 0, flexShrink: 1 }}
              >
                <QuotaStrip
                  accounts={quota}
                  density="compact"
                  frameless
                  shortcut="␣TU"
                  onInspect={onOpenUsage}
                  sx={{ minWidth: 0, flexShrink: 1 }}
                />
              </Box>
            ) : quotaLoading ? (
              <Box
                component="span"
                data-desktop-topbar-action="usage"
                data-desktop-quota
                sx={{ display: "inline-flex", alignItems: "center", flexShrink: 0 }}
              >
                <StatusLineSegment
                  label={
                    <Stack direction="row" spacing={0.55} alignItems="center">
                      <Box component="span">Loading usage…</Box>
                      <Keycap keys="␣TU" size="xs" />
                    </Stack>
                  }
                  onClick={onOpenUsage}
                />
              </Box>
            ) : null}
            <StatusLineTrailingSegments
              fenced={fenced}
              onReload={onReload}
              status={status}
              syncLabel={syncLabel}
              syncColor={syncColor}
              syncTooltip={syncTooltip}
              syncLive={syncLive}
              onRetrySync={onRetrySync}
              onOpenCommands={onOpenCommands}
              onOpenShortcuts={onOpenShortcuts}
            />
          </>
        }
      />
    </Box>
  );
}
