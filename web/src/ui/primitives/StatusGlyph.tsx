import { Box, Tooltip } from "@mui/material";
import {
  CallSplitOutlined,
  CheckCircleOutlineRounded,
  ErrorOutlineRounded,
  GpsFixedOutlined,
  HourglassEmptyRounded,
  LinkOffRounded,
  LockOutlined,
  PauseCircleOutlineRounded,
  SubdirectoryArrowRightRounded,
} from "@mui/icons-material";
import { type UiIconSize, type UiTone, uiIconDesignPx, uiIconSize } from "../tokens/designTokens";
import { LoadingMark } from "./StatusBadge";
import { useUiTokens } from "./useUiTokens";

/**
 * Status vocabulary drawn as one glyph. Words never take a pill in chrome,
 * tabs or rows: the glyph carries the state (`running` animates), the word
 * lives in the tooltip and the accessible name (FOCUS.md "Status is a glyph").
 */
export type GlyphStatus =
  | "running"
  | "done"
  | "failed"
  | "waiting"
  | "interrupted"
  | "detached"
  | "spawned"
  | "fork"
  | "target"
  | "target-pinned";

const GLYPH: Record<GlyphStatus, { tone: UiTone; word: string }> = {
  running: { tone: "accent", word: "Running" },
  done: { tone: "success", word: "Done" },
  failed: { tone: "error", word: "Failed" },
  waiting: { tone: "neutral", word: "Waiting" },
  interrupted: { tone: "warning", word: "Interrupted" },
  detached: { tone: "warning", word: "Detached" },
  spawned: { tone: "info", word: "Spawned worker" },
  fork: { tone: "warning", word: "Fork" },
  target: { tone: "accent", word: "Prompt target" },
  "target-pinned": { tone: "warning", word: "Prompt target · pinned" },
};

/** Maps legacy status words (`Doing`, `Done`, `Fork`…) onto the glyph vocabulary. */
export function glyphStatusFromWord(word: string | undefined): GlyphStatus | undefined {
  switch (word?.trim().toLowerCase()) {
    case "doing":
    case "running":
    case "in_progress":
    case "working":
      return "running";
    case "done":
    case "completed":
    case "ready":
    case "resolved":
      return "done";
    case "failed":
    case "error":
      return "failed";
    case "pending":
    case "queued":
    case "waiting":
    case "idle":
      return "waiting";
    case "interrupted":
    case "paused":
      return "interrupted";
    case "detached":
      return "detached";
    case "spawned":
    case "worker":
      return "spawned";
    case "fork":
    case "forked":
      return "fork";
    default:
      return undefined;
  }
}

export interface StatusGlyphProps {
  status: GlyphStatus;
  /** Tooltip / accessible text; defaults to the status word. */
  label?: string | undefined;
  size?: UiIconSize | undefined;
  tooltip?: boolean | undefined;
}

export function StatusGlyph({
  status,
  label,
  size = "sm",
  tooltip = true,
}: StatusGlyphProps): React.JSX.Element {
  const tokens = useUiTokens();
  const meta = GLYPH[status];
  const text = label ?? meta.word;
  const color = meta.tone === "neutral" ? tokens.text.muted : tokens.tones[meta.tone].fg;
  const iconSize = uiIconSize(size);
  const iconSx = { fontSize: iconSize, color };
  const glyph =
    status === "running" ? (
      <LoadingMark tone="accent" size={Math.max(1, uiIconDesignPx(size) - 2)} decorative />
    ) : status === "done" ? (
      <CheckCircleOutlineRounded sx={iconSx} />
    ) : status === "failed" ? (
      <ErrorOutlineRounded sx={iconSx} />
    ) : status === "waiting" ? (
      <HourglassEmptyRounded sx={iconSx} />
    ) : status === "interrupted" ? (
      <PauseCircleOutlineRounded sx={iconSx} />
    ) : status === "detached" ? (
      <LinkOffRounded sx={iconSx} />
    ) : status === "spawned" ? (
      <SubdirectoryArrowRightRounded sx={iconSx} />
    ) : status === "fork" ? (
      <CallSplitOutlined sx={iconSx} />
    ) : status === "target-pinned" ? (
      <LockOutlined sx={iconSx} />
    ) : (
      <GpsFixedOutlined sx={iconSx} />
    );
  const content = (
    <Box
      component="span"
      role="img"
      aria-label={text}
      data-ui-status-glyph={status}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: iconSize,
        height: iconSize,
        flexShrink: 0,
        lineHeight: 0,
      }}
    >
      {glyph}
    </Box>
  );
  return tooltip ? (
    <Tooltip title={text} placement="bottom" disableInteractive>
      {content}
    </Tooltip>
  ) : (
    content
  );
}
