import { desktopSize } from "../surface/desktopSize";
import {
  alpha,
  Box,
  ButtonBase,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  KeyboardDoubleArrowLeft,
  KeyboardDoubleArrowRight,
} from "@mui/icons-material";
import type { SessionMeta } from "../protocol";
import { DESKTOP_INSET_RADIUS } from "./DesktopEmbeddedControl";
import { DesktopSessionsRail as DesktopSessionsRailShell, DESKTOP_SESSIONS_RAIL_WIDTH } from "./DesktopSessionsRail";
import { type DesktopPane, useDesktopWorkspace } from "./DesktopWorkspaceController";
import { DesktopShortcut, LeaderKeycap } from "./commands/DesktopKeycap";
import { DESKTOP_SHORTCUTS, DESKTOP_WORKSPACE_KEYS } from "./commands/workspaceShortcuts";
import type { RailGroup } from "./sessionsRailGroups";
const PANE_LABEL: Record<DesktopPane, string> = {
  sessions: "Sessions",
  prompt: "Prompt",
  conversation: "Conversation",
};

const PANE_KEY: Record<DesktopPane, string> = {
  sessions: DESKTOP_WORKSPACE_KEYS.toggleSessions,
  prompt: DESKTOP_WORKSPACE_KEYS.togglePrompt,
  conversation: DESKTOP_WORKSPACE_KEYS.toggleConversation,
};

const PANE_SHORTCUT: Record<DesktopPane, string> = {
  sessions: DESKTOP_SHORTCUTS.toggleSessions,
  prompt: DESKTOP_SHORTCUTS.togglePrompt,
  conversation: DESKTOP_SHORTCUTS.toggleConversation,
};

/** Width of a collapsed Prompt/Conversation rail. */
export const DESKTOP_PANE_RAIL_WIDTH = 36;
export { DESKTOP_SESSIONS_RAIL_WIDTH };

/**
 * Sessions and Prompt fold toward the left edge, Conversation toward the
 * right. The chevron always points where the pane will go.
 */
function CollapseGlyph(
  { pane, collapsed }: { pane: DesktopPane; collapsed: boolean },
): React.JSX.Element {
  const towardLeft = (pane === "conversation") === collapsed;
  const Icon = towardLeft ? KeyboardDoubleArrowLeft : KeyboardDoubleArrowRight;
  return <Icon sx={{ fontSize: desktopSize(16), width: desktopSize(16), height: desktopSize(16), flexShrink: 0 }} />;
}

/**
 * The pane's leader slot (`␣ZS` `␣ZP` `␣ZC`). Arming the leader lights all three
 * across the screen, left to right.
 */
function PaneKeycap({ pane }: { pane: DesktopPane }): React.JSX.Element {
  return <LeaderKeycap leaderKey={PANE_KEY[pane]} />;
}

function PaneTooltip(
  { pane, collapsed }: { pane: DesktopPane; collapsed: boolean },
): React.JSX.Element {
  return (
    <Stack direction="row" alignItems="center" spacing={0.75}>
      <span>{collapsed ? "Expand" : "Collapse"} {PANE_LABEL[pane]}</span>
      <DesktopShortcut shortcut={PANE_SHORTCUT[pane]} compact />
    </Stack>
  );
}

/** Header control that folds its pane away. */
export function DesktopPaneCollapseButton(
  { pane, sx }: { pane: DesktopPane; sx?: object },
): React.JSX.Element {
  const workspace = useDesktopWorkspace();
  return (
    <Tooltip title={<PaneTooltip pane={pane} collapsed={false} />} enterDelay={350}>
      <ButtonBase
        data-desktop-pane-collapse={pane}
        aria-label={`Collapse ${PANE_LABEL[pane]}`}
        aria-keyshortcuts={PANE_SHORTCUT[pane]}
        // Keep keyboard focus where it is; the command moves it if needed.
        onMouseDown={(event): void => event.preventDefault()}
        onClick={(): void => workspace.togglePane(pane)}
        sx={{
          height: desktopSize(24),
          px: 0.5,
          gap: 0.4,
          flexShrink: 0,
          borderRadius: `${DESKTOP_INSET_RADIUS}px`,
          color: "text.secondary",
          border: 1,
          borderColor: "transparent",
          transition: "background-color 120ms ease, border-color 120ms ease, color 120ms ease",
          "&:hover": {
            color: "primary.main",
            borderColor: (theme) => alpha(theme.palette.primary.main, 0.28),
            bgcolor: (theme) => alpha(theme.palette.primary.main, 0.06),
          },
          "&.Mui-focusVisible": {
            borderColor: "primary.main",
            boxShadow: (theme) => `0 0 0 2px ${alpha(theme.palette.primary.main, 0.16)}`,
          },
          ...sx,
        }}
      >
        <CollapseGlyph pane={pane} collapsed={false} />
        <PaneKeycap pane={pane} />
      </ButtonBase>
    </Tooltip>
  );
}

/** Shared hover/focus material for the clickable collapsed rails. */
function railSx(side: "left" | "right") {
  return {
    flex: "0 0 auto",
    alignSelf: "stretch",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 1,
    py: 1,
    cursor: "pointer",
    color: "text.secondary",
    bgcolor: (theme: import("@mui/material").Theme) =>
      alpha(theme.palette.background.paper, 0.24),
    [side === "left" ? "borderRight" : "borderLeft"]: 1,
    borderColor: "divider",
    transition: "background-color 120ms ease, color 120ms ease",
    "&:hover": {
      color: "primary.main",
      bgcolor: (theme: import("@mui/material").Theme) =>
        alpha(theme.palette.primary.main, 0.05),
    },
    "&.Mui-focusVisible": {
      outline: "none",
      boxShadow: (theme: import("@mui/material").Theme) =>
        `inset 0 0 0 2px ${alpha(theme.palette.primary.main, 0.5)}`,
    },
  };
}

function RailLabel({ children }: { children: string }): React.JSX.Element {
  return (
    <Typography
      component="span"
      variant="overline"
      sx={{
        writingMode: "vertical-rl",
        fontWeight: 700,
        letterSpacing: "0.12em",
        lineHeight: 1,
        whiteSpace: "nowrap",
        userSelect: "none",
      }}
    >
      {children}
    </Typography>
  );
}

/** Small count badge stacked under a rail label. */
export function DesktopRailCount(
  { count, label }: { count: number; label: string },
): React.JSX.Element | null {
  if (count <= 0) return null;
  return (
    <Tooltip title={`${String(count)} ${label}`} placement="right">
      <Box
        component="span"
        aria-label={`${String(count)} ${label}`}
        sx={{
          minWidth: desktopSize(20),
          height: desktopSize(18),
          px: 0.5,
          display: "inline-grid",
          placeItems: "center",
          borderRadius: 99,
          fontSize: desktopSize(11),
          fontWeight: 700,
          fontVariantNumeric: "tabular-nums",
          color: "primary.main",
          bgcolor: (theme) => alpha(theme.palette.primary.main, 0.12),
        }}
      >
        {count > 99 ? "99+" : count}
      </Box>
    </Tooltip>
  );
}

/**
 * A collapsed Prompt or Conversation. The whole strip is one target: click
 * anywhere to restore. It keeps the pane's name, its restore chord, and the
 * few signals that matter while it is out of view (queued work, agent
 * activity) so collapsing never hides state the user is waiting on.
 */
export function DesktopCollapsedPaneRail({
  pane,
  side,
  indicators,
}: {
  pane: "prompt" | "conversation";
  side: "left" | "right";
  indicators?: React.ReactNode;
}): React.JSX.Element {
  const workspace = useDesktopWorkspace();
  return (
    <Tooltip
      title={<PaneTooltip pane={pane} collapsed />}
      placement={side === "left" ? "right" : "left"}
      enterDelay={350}
    >
      <ButtonBase
        component="aside"
        data-desktop-collapsed-rail={pane}
        aria-label={`Expand ${PANE_LABEL[pane]}`}
        aria-keyshortcuts={PANE_SHORTCUT[pane]}
        onMouseDown={(event): void => event.preventDefault()}
        onClick={(): void => workspace.togglePane(pane)}
        sx={{ ...railSx(side), width: DESKTOP_PANE_RAIL_WIDTH }}
      >
        <CollapseGlyph pane={pane} collapsed />
        <PaneKeycap pane={pane} />
        <RailLabel>{PANE_LABEL[pane]}</RailLabel>
        {indicators}
      </ButtonBase>
    </Tooltip>
  );
}

export function DesktopSessionsRail({
  groups,
  activeId,
  allowNewSession,
  onPick,
  onNew,
  renderStatus,
  footer,
}: {
  groups: readonly RailGroup[];
  activeId: string | null;
  allowNewSession: boolean;
  onPick: (id: string) => void;
  onNew: () => void;
  renderStatus: (session: SessionMeta) => React.ReactNode;
  footer?: React.ReactNode;
}): React.JSX.Element {
  const workspace = useDesktopWorkspace();
  const expandButton = (
    <Tooltip title={<PaneTooltip pane="sessions" collapsed />} placement="right" enterDelay={350}>
      <ButtonBase
        data-desktop-collapsed-rail="sessions"
        aria-label="Expand Sessions"
        aria-keyshortcuts={DESKTOP_SHORTCUTS.toggleSessions}
        onMouseDown={(event): void => event.preventDefault()}
        onClick={(): void => workspace.togglePane("sessions")}
        sx={{
          height: desktopSize(30),
          px: 0.6,
          gap: 0.4,
          borderRadius: `${DESKTOP_INSET_RADIUS}px`,
          color: "text.secondary",
          WebkitAppRegion: "no-drag",
          "&:hover": { color: "primary.main", bgcolor: "action.hover" },
          "&.Mui-focusVisible": {
            boxShadow: (theme) => `inset 0 0 0 2px ${alpha(theme.palette.primary.main, 0.5)}`,
          },
        }}
      >
        <CollapseGlyph pane="sessions" collapsed />
        <PaneKeycap pane="sessions" />
      </ButtonBase>
    </Tooltip>
  );
  return (
    <DesktopSessionsRailShell
      groups={groups}
      activeId={activeId}
      allowNewSession={allowNewSession}
      onPick={onPick}
      onNew={onNew}
      renderStatus={renderStatus}
      footer={footer}
      expandButton={expandButton}
    />
  );
}
