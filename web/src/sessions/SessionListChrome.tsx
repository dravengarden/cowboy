import { Circle, Schedule } from "@mui/icons-material";
import {
  alpha,
  Box,
  Button,
  Chip,
  CircularProgress,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useExploreSessionState } from "../explore/exploreStore";
import type { SessionMeta } from "../protocol";
import { fireLabel, fireRel } from "../scheduleTime";
import type { SessionInfoPayload } from "../sessionOverview";
import { SessionOverviewRows } from "../SessionOverviewRows";
import { statusColor } from "../SessionStatusDot";
import type { FolderActivity } from "../sessionTree";
import { glyphSize } from "../surface/desktopSize";

export function FolderActivityBadges({
    activity,
    total,
}: {
    activity: FolderActivity;
    total: number;
}): React.JSX.Element | null {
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
                    height: "1.375rem",
                    px: 0.75,
                    borderRadius: 99,
                    bgcolor: "action.hover",
                    fontSize: "0.75rem",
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
                bgcolor: (theme) => alpha(theme.palette.primary.main, 0.1),
                color: "primary.main",
                fontSize: "0.6875rem",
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
export function MovePickLabel({ label, typed }: { label: string; typed: string }): React.JSX.Element {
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
                boxShadow: (theme) => `0 0 0 3px ${alpha(theme.palette.primary.main, 0.3)}, 0 2px 8px ${alpha(theme.palette.common.black, 0.35)}`,
            }}
        >
            {done > 0 && <Box component="span" sx={{ opacity: 0.45 }}>{label.slice(0, done)}</Box>}
            {label.slice(done)}
        </Box>
    );
}

/** Darkens everything but the Sessions sidebar while a Move pick waits: a
 *  fixed frame over the sidebar whose huge shadow is the scrim. */
export function SessionsSpotlight({ anchor }: { anchor: React.RefObject<HTMLElement | null> }): React.JSX.Element | null {
    const [rect, setRect] = useState<DOMRect | null>(null);
    useLayoutEffect(() => {
        const update = (): void => setRect(
            anchor.current?.closest<HTMLElement>("[data-desktop-region='sessions.list']")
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
                boxShadow: (theme) => `0 0 0 200vmax ${alpha(theme.palette.common.black, theme.palette.mode === "dark" ? 0.6 : 0.5)}`,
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
    const reloadButton = stalled
        ? (
            <Button
                size="small"
                variant="outlined"
                onClick={(): void => globalThis.location.reload()}
                sx={{ alignSelf: compact ? "stretch" : "center", mt: 0.5, textTransform: "none" }}
            >
                Taking a while — reload
            </Button>
        )
        : null;
    // Sidebar: a short stack of rounded rows standing in for session items, fading
    // down so the list reads as "settling" rather than a wall of identical bars.
    if (compact) {
        return (
            <Stack data-boot-loading spacing={0.75} sx={{ px: 1, py: 1 }} aria-label="Loading sessions">
                {[0, 1, 2, 3, 4].map((i) => (
                    <Skeleton
                        key={i}
                        variant="rounded"
                        height={36}
                        animation="wave"
                        sx={{ borderRadius: 1.5, opacity: 1 - i * 0.16 }}
                    />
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
                    <Skeleton
                        variant="text"
                        width={row % 2 === 0 ? 180 : 130}
                        animation="wave"
                        sx={{ fontSize: "0.85rem" }}
                    />
                    <Skeleton
                        variant="rounded"
                        width="100%"
                        height={row % 2 === 0 ? 72 : 52}
                        animation="wave"
                        sx={{ borderRadius: 2 }}
                    />
                </Stack>
            ))}
            {reloadButton}
        </Stack>
    );
}

// --- Info: per-session dialog + the Settings storage panel ------------------
// Both read the daemon's HTTP info endpoints (GET, no WS) and surface the
// capacity numbers the audit flagged — events are the unbounded grower.

export function DesktopSessionInfoPanel(
    { session }: { session: SessionMeta | null },
): React.JSX.Element {
    const [info, setInfo] = useState<SessionInfoPayload | null>(null);
    const [error, setError] = useState(false);
    useEffect(() => {
        if (!session) {
            setInfo(null);
            return undefined;
        }
        setInfo(null);
        setError(false);
        const ctrl = new AbortController();
        void fetch(`/api/sessions/${encodeURIComponent(session.id)}/info`, {
            signal: ctrl.signal,
        })
            .then((response) =>
                response.ok
                    ? response.json() as Promise<SessionInfoPayload>
                    : Promise.reject(new Error("not found"))
            )
            .then(setInfo)
            .catch(() => {
                if (!ctrl.signal.aborted) setError(true);
            });
        return () => ctrl.abort();
    }, [session?.id]);

    return (
        <Box
            aria-label="Session information"
            sx={{
                minWidth: 0,
                p: 2,
                border: 1,
                borderColor: "divider",
                borderRadius: 2,
                bgcolor: (theme) => alpha(theme.palette.text.primary, 0.025),
            }}
        >
            <Typography variant="overline" color="text.secondary">Overview</Typography>
            {error
                ? <Typography color="error" variant="body2" sx={{ mt: 1 }}>Couldn't load session info.</Typography>
                : !info
                ? <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Loading…</Typography>
                : <SessionOverviewRows info={info} live={session} />}
        </Box>
    );
}

