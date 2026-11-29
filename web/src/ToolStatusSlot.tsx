import { Box, CircularProgress } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";
import { CheckRounded, ErrorOutline, WarningAmberRounded } from "@mui/icons-material";

const TOOL_STATUS_SLOT_SX = {
  width: "1.05em",
  height: "1.05em",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  transition: "color 280ms ease-out",
} as const;

const TOOL_ALERT_ICON_SX = { fontSize: "0.95em", flexShrink: 0 } as const;

const TOOL_DONE_ICON_SX = (theme: Theme) => ({
  fontSize: "0.95em",
  flexShrink: 0,
  color: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.78 : 0.72),
});

const TOOL_PENDING_DOT_SX = (theme: Theme) => ({
  width: 6,
  height: 6,
  borderRadius: "50%",
  bgcolor: alpha(theme.palette.text.secondary, theme.palette.mode === "dark" ? 0.45 : 0.38),
});

const TOOL_SPINNER_MOBILE_SX = {
  "& .MuiCircularProgress-svg": {
    animation: "none",
    transform: "none",
    animationPlayState: "inherit",
  },
  "& .MuiCircularProgress-circle": {
    animation: "cowboy-loading-dash 600ms linear infinite",
    animationPlayState: "inherit",
  },
  "@media (prefers-reduced-motion: reduce)": {
    "& .MuiCircularProgress-circle": { animation: "none" },
  },
} as const;

/** Unified trailing status icon slot for collapsed tool cards.
 *  Keeps constant square geometry across pending -> in_progress ->
 *  completed/failed/interrupted so text never shifts or reflows on change. */
export function ToolStatusSlot({
  status,
  desktop,
}: {
  status: string;
  desktop: boolean;
}): React.JSX.Element {
  const failed = status === "failed";
  const interrupted = status === "interrupted" || status === "cancelled";
  return (
    <Box component="span" data-tool-status-slot sx={TOOL_STATUS_SLOT_SX}>
      {status === "in_progress" ? (
        <CircularProgress
          size="0.92em"
          color="primary"
          aria-hidden
          data-tool-status-glyph="in_progress"
          sx={desktop ? undefined : TOOL_SPINNER_MOBILE_SX}
        />
      ) : failed ? (
        <ErrorOutline
          color="error"
          aria-hidden
          data-tool-status-glyph="failed"
          sx={TOOL_ALERT_ICON_SX}
        />
      ) : interrupted ? (
        <WarningAmberRounded
          color="warning"
          aria-hidden
          data-tool-status-glyph="interrupted"
          sx={TOOL_ALERT_ICON_SX}
        />
      ) : status === "completed" ? (
        <CheckRounded aria-hidden data-tool-status-glyph="completed" sx={TOOL_DONE_ICON_SX} />
      ) : (
        <Box
          component="span"
          aria-hidden
          data-tool-status-glyph="pending"
          sx={TOOL_PENDING_DOT_SX}
        />
      )}
    </Box>
  );
}
