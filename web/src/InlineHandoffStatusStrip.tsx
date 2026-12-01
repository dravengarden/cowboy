import { useState } from "react";
import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CallSplitOutlined from "@mui/icons-material/CallSplitOutlined";
import ErrorOutline from "@mui/icons-material/ErrorOutline";
import { prettifyCrashDetail } from "./crashDetail";
import { reloadSession } from "./sessionReload";
import { handoffOperation, SessionHandoffCancel } from "./SessionHandoffCancel";
import { useStoreSelector } from "./store";
import { glyphSize } from "./surface/desktopSize";
import { bottomEdgeLoadingSx } from "./thoughtSurface";

function focusComposer(): void {
  document.querySelector<HTMLElement>(
    "[data-mobile-primary-composer] [data-mobile-editor-area] [contenteditable='true'], " +
      "[data-desktop-region='prompt.composer'] [contenteditable='true']",
  )?.focus();
}

function BlockedStripContent({
  sessionId,
  location,
  detail,
}: {
  sessionId: string;
  location: string;
  detail: string | null;
}): React.JSX.Element {
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");
  const retry = (): void => {
    setRetrying(true);
    setError("");
    void reloadSession(sessionId)
      .catch((failure: unknown) =>
        setError(failure instanceof Error ? failure.message : "Retry did not start"),
      )
      .finally(() => setRetrying(false));
  };
  return (
    <Stack role="alert" spacing={1} sx={{ flex: 1, minWidth: 0 }}>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
        <Stack direction="row" spacing={0.85} alignItems="center" sx={{ minWidth: 0 }}>
          <ErrorOutline color="error" sx={{ fontSize: glyphSize(18), flexShrink: 0 }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
              Session didn't start
              {location ? ` · ${location}` : ""}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
              {detail ? prettifyCrashDetail(detail) : "The agent stopped before its first turn."}
            </Typography>
          </Box>
        </Stack>
        <Button
          data-session-start-retry
          variant="contained"
          size="small"
          disableElevation
          disabled={retrying}
          onClick={retry}
          sx={{ borderRadius: 999, textTransform: "none", px: 1.5, minHeight: 32 }}
        >
          {retrying ? "Retrying…" : "Retry"}
        </Button>
      </Stack>
      {error && <Alert severity="error" sx={{ py: 0.25 }}>{error}</Alert>}
    </Stack>
  );
}

/** Compact in-flow status strip anchored below inherited ancestor history when
 *  a forked or replaced session is preparing, blocked, or awaiting its first
 *  prompt. Replaces the jarring full-page blank spinner with calm continuity. */
export function InlineHandoffStatusStrip({
  sessionId,
  kind,
  location,
  agent,
  sleeping = false,
  crashDetail = null,
}: {
  sessionId: string;
  kind: "preparing" | "blocked" | "ready";
  location: string;
  agent: string;
  sleeping?: boolean | undefined;
  crashDetail?: string | null | undefined;
}): React.JSX.Element {
  const { operation, queuedCount } = useStoreSelector((state) => {
    const continued = state.sessions.some((s) => s.id === sessionId && Boolean(s.continued_from));
    const queue = state.queues.get(sessionId) ?? [];
    let op: string | undefined;
    if (continued) {
      for (const row of queue) {
        const found = row.status === undefined ? handoffOperation(row.cmid) : undefined;
        if (found !== undefined) {
          op = found;
          break;
        }
      }
    }
    return { operation: op, queuedCount: queue.length };
  }, (a, b) => a.operation === b.operation && a.queuedCount === b.queuedCount);

  if (kind === "ready") {
    return (
      <Box
        role="region"
        aria-label={`Forked conversation ready for ${agent}`}
        onClick={focusComposer}
        sx={(theme) => {
          const dark = theme.palette.mode === "dark";
          return {
            mt: 1.5,
            px: 1.5,
            py: 1.15,
            borderRadius: { xs: "14px", sm: "10px" },
            border: "none",
            bgcolor: theme.palette.background.paper,
            boxShadow: dark
              ? `0 2px 8px ${alpha(theme.palette.common.black, 0.28)}, inset 0 1px 0 rgba(255, 255, 255, 0.055)`
              : "0 2px 8px rgba(15, 23, 42, 0.04), 0 1px 2px rgba(15, 23, 42, 0.045)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 1.25,
            cursor: "text",
            transition: "background-color 180ms ease, box-shadow 180ms ease",
            "&:hover": {
              bgcolor: `color-mix(in srgb, ${theme.palette.background.paper} ${dark ? 92 : 95}%, ${theme.palette.primary.main})`,
            },
          };
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          <CallSplitOutlined sx={{ fontSize: glyphSize(16), color: "primary.main", flexShrink: 0 }} />
          <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }}>
            <Box component="span" sx={{ color: "text.primary", fontWeight: 500 }}>
              {agent}
            </Box>
            {sleeping
              ? " starts when you send your next message."
              : " is ready on this branch — write a message to continue."}
            {location ? ` (${location})` : ""}
          </Typography>
        </Stack>
      </Box>
    );
  }

  const isBlocked = kind === "blocked";
  return (
    <Box
      data-handoff-status-strip={kind}
      sx={(theme) => {
        const dark = theme.palette.mode === "dark";
        const fill = theme.palette.background.paper;
        const accent = isBlocked ? theme.palette.error.main : theme.palette.primary.main;
        return {
          position: "relative",
          overflow: "hidden",
          mt: 1.5,
          px: 1.5,
          py: 1.2,
          borderRadius: { xs: "14px", sm: "10px" },
          border: "none",
          bgcolor: `color-mix(in srgb, ${fill} ${dark ? (isBlocked ? 88 : 87) : (isBlocked ? 94 : 90)}%, ${accent})`,
          boxShadow: isBlocked
            ? dark
              ? `0 1px 4px ${alpha(theme.palette.common.black, 0.28)}, inset 0 1px 0 rgba(255, 255, 255, 0.055)`
              : `0 2px 6px ${alpha(accent, 0.14)}, 0 1px 2px rgba(15, 23, 42, 0.04)`
            : dark
              ? `0 2px 12px ${alpha(accent, 0.22)}, inset 0 1px 0 rgba(255, 255, 255, 0.06)`
              : `0 2px 10px ${alpha(accent, 0.12)}, 0 1px 3px rgba(15, 23, 42, 0.04)`,
          ...(!isBlocked && {
            "&::after": bottomEdgeLoadingSx(
              theme.palette.primary.main,
              theme.palette.primary.light,
              dark,
            ),
          }),
        };
      }}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1}
        alignItems={{ xs: "stretch", sm: "center" }}
        justifyContent="space-between"
        sx={{ position: "relative", zIndex: 1 }}
      >
        {isBlocked ? (
          <BlockedStripContent sessionId={sessionId} location={location} detail={crashDetail} />
        ) : (
          <Stack role="status" direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
            <CircularProgress size="0.95rem" thickness={4} sx={{ color: "primary.main", flexShrink: 0 }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
                Preparing {agent}
                {location ? ` · ${location}` : ""}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                {queuedCount > 0
                  ? "Workspace and session are starting — your message will send automatically."
                  : "Creating an isolated workspace and connecting the agent."}
              </Typography>
            </Box>
          </Stack>
        )}
        {operation !== undefined && (
          <Box sx={{ flexShrink: 0, alignSelf: { xs: "flex-end", sm: "center" } }}>
            <SessionHandoffCancel sessionId={sessionId} operation={operation} />
          </Box>
        )}
      </Stack>
    </Box>
  );
}
