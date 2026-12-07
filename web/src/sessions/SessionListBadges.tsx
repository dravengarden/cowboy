import { cssTint, tokenVar, shadeVar } from "../ui/themes/variables";
import { uiSize, UI_RADIUS, UI_TYPE } from "../ui/tokens/designTokens";
import { Circle, PendingActionsOutlined, Schedule } from "@mui/icons-material";
import { Box, Button, Chip, CircularProgress, Stack, Tooltip, Typography } from "@mui/material";
import { AccountBadge } from "../AccountBadge";
import { sessionAccountIdentity } from "../accountIdentity";
import { SessionActionBadge } from "../SessionAttention";
import { SessionNextMessageBadge } from "../SessionContextCue";
import { SessionMachineBadge } from "../SessionMachineBadge";
import { SessionObligationBadge } from "../SessionOfflineBadges";
import { sessionListProjectLabel } from "../sessionProject";
import { SessionUpdateBadge } from "../SessionUpdateBadge";
import type { SubscriptionSnapshot } from "../subscriptionAccounts";
import { LoadingMark, MicroBadgeLine, type MicroBadgeSpec } from "../ui";
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useExploreSessionState } from "../explore/exploreStore";
import type { SessionMeta } from "../protocol";
import { fireLabel, fireRel } from "../scheduleTime";
import { statusColor } from "../SessionStatusDot";
import type { FolderActivity } from "../sessionTree";
import { glyphSize } from "../surface/desktopSize";
import { SkeletonBlock, SkeletonLine } from "../ui/primitives/Loading";

export function FolderActivityBadges({
  activity,
  total,
  desktop = false,
}: {
  activity: FolderActivity;
  total: number;
  desktop?: boolean;
}): React.JSX.Element | null {
  if (desktop) return <DesktopFolderActivity activity={activity} total={total} />;
  const parts: { key: string; count: number; glyph: React.ReactNode; label: string }[] = [
    {
      key: "working",
      count: activity.working,
      label: "working",
      glyph: (
        <CircularProgress
          data-session-activity="true"
          size="0.875rem"
          thickness={7}
          disableShrink
          color="inherit"
          sx={{ color: statusColor("busy"), flexShrink: 0 }}
        />
      ),
    },
    {
      key: "attention",
      count: activity.attention,
      label: activity.attention === 1 ? "needs attention" : "need attention",
      glyph: <Circle sx={{ fontSize: glyphSize(8), color: statusColor("interrupted") }} />,
    },
    {
      key: "live",
      count: activity.live,
      label: "ready",
      glyph: <Circle sx={{ fontSize: glyphSize(8), color: statusColor("running") }} />,
    },
  ].filter((part) => part.count > 0);
  if (parts.length === 0) return null;
  const summary = [
    ...parts.map((part) => `${String(part.count)} ${part.label}`),
    `${String(total)} total`,
  ].join(" · ");
  return (
    <Tooltip title={summary} enterDelay={300}>
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.75}
        aria-label={summary}
        data-folder-activity
        sx={{
          flexShrink: 0,
          height: uiSize(18),
          px: uiSize(6),
          borderRadius: `${UI_RADIUS.inset}px`,
          bgcolor: "action.hover",
          fontSize: UI_TYPE.xs,
          fontWeight: 650,
          fontVariantNumeric: "tabular-nums",
          color: "text.secondary",
        }}
      >
        {parts.map((part) => (
          <Stack key={part.key} direction="row" alignItems="center" spacing={0.4}>
            {part.glyph}
            <Box component="span" sx={{ minWidth: "1ch", textAlign: "center", lineHeight: 1 }}>
              {part.count}
            </Box>
          </Stack>
        ))}
      </Stack>
    </Tooltip>
  );
}

function DesktopFolderActivity({ activity, total }: { activity: FolderActivity; total: number }) {
  const badges: MicroBadgeSpec[] = [];
  if (activity.attention)
    badges.push({
      id: "attention",
      tone: "warning",
      count: activity.attention,
      label: `${activity.attention} need attention · ${total} total`,
      icon: <PendingActionsOutlined />,
    });
  if (activity.working)
    badges.push({
      id: "working",
      tone: "accent",
      count: activity.working,
      label: `${activity.working} working · ${total} total`,
      icon: <LoadingMark size={10} decorative />,
    });
  if (activity.live)
    badges.push({
      id: "live",
      tone: "success",
      count: activity.live,
      label: `${activity.live} ready · ${total} total`,
      icon: <Circle />,
    });
  if (!badges.length) return null;
  return (
    <Box data-desktop-folder-activity sx={{ minWidth: 0, display: "flex" }}>
      <MicroBadgeLine badges={badges} />
    </Box>
  );
}

// Scheduled-draft indicator: shown when a session has ≥1 draft with a future
// fire time (`next_schedule_ms` = the soonest). A calm clock glyph in info blue
// (a pending schedule is a notice, not a status/failure — conventions/ui.md §4),
// orthogonal to StatusDot. Tooltip spells out when.
export function ScheduleBadge({ meta }: { meta: SessionMeta }): React.JSX.Element | null {
  const ms = meta.next_schedule_ms;
  if (ms === undefined) return null;
  return <ScheduleBadgeIcon ms={ms} />;
}

// Its own clock: a memoized session row does not re-render merely because
// time passed, so the relative label must refresh itself.
export function ScheduleBadgeIcon({ ms }: { ms: number }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = globalThis.setInterval(() => setNow(Date.now()), 30_000);
    return () => globalThis.clearInterval(timer);
  }, []);
  return (
    <Tooltip title={`Scheduled · ${fireLabel(ms, now)} (${fireRel(ms, now)})`} enterDelay={300}>
      <Schedule sx={{ fontSize: glyphSize(15), flexShrink: 0, color: "info.main" }} />
    </Tooltip>
  );
}

export function SessionProjectionBadge({
  sessionId,
}: {
  sessionId: string;
}): React.JSX.Element | null {
  const { projection } = useExploreSessionState(sessionId);
  if (projection !== "explore") return null;
  return (
    <Chip
      size="small"
      label="PAGE"
      aria-label="Page view"
      color="primary"
      sx={{
        height: "1.65em",
        minWidth: "4.2em",
        flexShrink: 0,
        bgcolor: cssTint(tokenVar("accent.solid"), 0.1),
        color: "primary.main",
        fontSize: UI_TYPE.xs,
        fontWeight: 700,
        letterSpacing: "0.06em",
        "& .MuiChip-label": {
          px: "0.65em",
          overflow: "visible",
        },
      }}
    />
  );
}

// Sessions-region row commands shared by the Desktop command layer (which
// dispatches them as DOM events on the focused row) and the list's own
// fallback key handler. See docs/sessions-folders.md and desktop/FOCUS.md.
/** The item a Move pick files (FOCUS.md "Move pick"). */
export interface MovePickSubject {
  readonly kind: "session" | "folder" | "draft";
  readonly id: string;
  /** Its Sessions-tree row key. */
  readonly key: string;
  readonly title: string;
}

/** A Move pick letter: loud on purpose, it is the only thing to read. The
 *  typed half of a two-letter label fades. */
export function MovePickLabel({
  label,
  typed,
}: {
  label: string;
  typed: string;
}): React.JSX.Element {
  const done = typed && label.startsWith(typed) ? typed.length : 0;
  return (
    <Box
      component="kbd"
      data-move-pick-label={label}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: "1.75rem",
        height: "1.75rem",
        px: "0.4rem",
        mr: "0.5rem",
        flexShrink: 0,
        borderRadius: "0.45rem",
        bgcolor: "primary.main",
        color: "primary.contrastText",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "0.95rem",
        fontWeight: 800,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        boxShadow: (theme) =>
          `0 0 0 3px ${cssTint(tokenVar("accent.solid"), 0.3)}, 0 2px 8px ${cssTint(shadeVar(theme.palette.mode), 0.35)}`,
      }}
    >
      {done > 0 && (
        <Box component="span" sx={{ opacity: 0.45 }}>
          {label.slice(0, done)}
        </Box>
      )}
      {label.slice(done)}
    </Box>
  );
}

/** Darkens everything but the Sessions sidebar while a Move pick waits: a
 *  fixed frame over the sidebar whose huge shadow is the scrim. */
export function SessionsSpotlight({
  anchor,
}: {
  anchor: React.RefObject<HTMLElement | null>;
}): React.JSX.Element | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    const update = (): void =>
      setRect(
        anchor.current
          ?.closest<HTMLElement>("[data-desktop-region='sessions.list']")
          ?.getBoundingClientRect() ?? null,
      );
    update();
    globalThis.addEventListener("resize", update);
    return () => globalThis.removeEventListener("resize", update);
  }, [anchor]);
  if (!rect) return null;
  return createPortal(
    <Box
      aria-hidden
      data-desktop-move-spotlight
      sx={{
        position: "fixed",
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        pointerEvents: "none",
        zIndex: (theme) => theme.zIndex.modal - 1,
        boxShadow: (theme) =>
          `0 0 0 200vmax ${cssTint(shadeVar(theme.palette.mode), theme.palette.mode === "dark" ? 0.6 : 0.5)}`,
        animation: "cowboyMovePickIn 140ms ease-out",
        "@keyframes cowboyMovePickIn": { from: { opacity: 0 }, to: { opacity: 1 } },
        "@media (prefers-reduced-motion: reduce)": { animation: "none" },
      }}
    />,
    document.body,
  );
}

export function LoadingState({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    const t = globalThis.setTimeout(() => setStalled(true), 8000);
    return () => globalThis.clearTimeout(t);
  }, []);
  const reloadButton = stalled ? (
    <Button
      size="small"
      variant="outlined"
      onClick={(): void => globalThis.location.reload()}
      sx={{ alignSelf: compact ? "stretch" : "center", mt: 0.5, textTransform: "none" }}
    >
      Taking a while — reload
    </Button>
  ) : null;
  // Sidebar: a short stack of rounded rows standing in for session items, fading
  // down so the list reads as "settling" rather than a wall of identical bars.
  if (compact) {
    return (
      <Stack data-boot-loading spacing={0.75} sx={{ px: 1, py: 1 }} aria-label="Loading sessions">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkeletonBlock key={i} height={24} sx={{ opacity: 1 - i * 0.16 }} />
        ))}
        {reloadButton}
      </Stack>
    );
  }
  // Main pane: a few transcript-shaped blocks (a short label + a message bubble),
  // alternating width + fading down, so it previews the conversation layout.
  return (
    <Stack
      spacing={2}
      // EXPLICIT width (not width:100%): this renders inside a
      // `width: max-content` centred container, where width:100% +
      // intrinsic-less skeletons collapse to a thin sliver (the reported
      // "thin line" bug). A fixed min(720, 90vw) gives the parent a definite
      // width so the bubbles fill it.
      sx={{ width: "min(720px, 90vw)", px: 2, py: 3 }}
      aria-label="Loading conversation"
      // Never save a screen that is itself a placeholder (bootSnapshot.ts).
      data-boot-loading
    >
      {[0, 1, 2].map((row) => (
        <Stack key={row} spacing={0.75} sx={{ width: "100%", opacity: 1 - row * 0.2 }}>
          <SkeletonLine size="sm" width={glyphSize(row % 2 === 0 ? 180 : 130)} />
          <SkeletonBlock height={row % 2 === 0 ? 46 : 34} radius="bubble" />
        </Stack>
      ))}
      {reloadButton}
    </Stack>
  );
}

// --- Info: per-session dialog + the Settings storage panel ------------------
// Both read the daemon's HTTP info endpoints (GET, no WS) and surface the
// capacity numbers the audit flagged — events are the unbounded grower.

export function SessionRowSecondaryMeta({
  session,
  accounts,
  handedOff,
  foldedChildren,
  onRequestInfo,
}: {
  session: SessionMeta;
  accounts: SubscriptionSnapshot | undefined;
  handedOff: ReadonlySet<string>;
  foldedChildren?: readonly SessionMeta[] | undefined;
  onRequestInfo: () => void;
}): React.JSX.Element {
  const s = session;
  const account = sessionAccountIdentity(accounts, session);
  const facts = (
    <>
      <SessionActionBadge session={session} foldedChildren={foldedChildren} />
      <SessionNextMessageBadge sessionId={session.id} />
      {handedOff.has(session.id) && (
        <Chip
          data-session-history
          size="small"
          label="History"
          title="Continued in a new agent; this session is read-only"
          sx={{
            height: uiSize(18),
            flexShrink: 0,
            fontSize: UI_TYPE.xs,
            border: "1px solid transparent",
            boxShadow: "none",
            color: "text.secondary",
            bgcolor: (theme) =>
              cssTint(tokenVar("text.secondary"), theme.palette.mode === "dark" ? 0.22 : 0.14),
            "& .MuiChip-label": { px: uiSize(6) },
          }}
        />
      )}
      {session.forked_from && (
        <Chip
          data-session-forked
          size="small"
          variant="outlined"
          label="Fork"
          title="Forks an earlier session's conversation with the same agent"
          sx={{
            height: uiSize(18),
            fontSize: UI_TYPE.xs,
            flexShrink: 0,
            "& .MuiChip-label": { px: uiSize(6) },
          }}
        />
      )}
      <SessionUpdateBadge session={s} />
      <SessionObligationBadge sessionId={session.id} />
      <SessionProjectionBadge sessionId={session.id} />
      {(session.system || (session.origin ?? "api") !== "web") && (
        <Chip
          size="small"
          label={session.system ? "System" : "External"}
          color={session.system ? "secondary" : "default"}
          sx={{
            height: uiSize(18),
            fontSize: UI_TYPE.xs,
            flexShrink: 0,
            "& .MuiChip-label": { px: uiSize(6) },
          }}
        />
      )}
      <ScheduleBadge meta={session} />
    </>
  );
  return (
    <Stack
      direction="row"
      alignItems="center"
      sx={{ minWidth: 0, maxWidth: "100%", flexWrap: "wrap", columnGap: 0.5, rowGap: 0.25 }}
    >
      <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>
        {sessionListProjectLabel(s)}
      </Typography>
      <SessionMachineBadge session={session} onInfo={onRequestInfo} compact />
      <AccountBadge account={account} />
      {facts}
    </Stack>
  );
}
