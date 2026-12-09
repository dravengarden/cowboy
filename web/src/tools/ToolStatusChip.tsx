import { CircularProgress } from "@mui/material";
import {
  CheckCircleOutlineOutlined,
  ErrorOutlineOutlined,
  HourglassEmptyOutlined,
} from "@mui/icons-material";
import { StatusChip } from "../StatusChip";
import { LoadingMark, MicroBadge, type UiTone } from "../ui";

export function toolStatusLabel(status: string): string {
  if (status === "completed") return "Done";
  if (status === "in_progress") return "Doing";
  // Other ACP states (pending, failed, interrupted) keep their wording but use
  // the same sentence case, so a raw lowercase value never reads as a
  // smaller, different badge beside Done/Doing.
  const words = status.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function ToolStatusChip({ status }: { status: string }): React.JSX.Element {
  // A running call uses the accent tone and a hairline spinner, the same
  // language as live managed calls and in-progress todos. Amber is reserved
  // for states that need attention (interrupted); next to red failures an
  // amber "Doing" read as an error.
  const running = status === "in_progress" || status === "pending";
  return (
    <StatusChip
      color={toolColor(status)}
      label={toolStatusLabel(status)}
      icon={running ? <CircularProgress size="0.75rem" thickness={5} color="inherit" /> : undefined}
      sx={running ? { "& .MuiChip-icon": { ml: 0.75, mr: -0.25 } } : undefined}
    />
  );
}

export function historyStatusTone(status: string): UiTone {
  if (status === "completed") return "success";
  if (status === "failed") return "error";
  if (status === "interrupted") return "warning";
  if (status === "pending" || status === "in_progress") return "accent";
  return "neutral";
}

export function historyStatusIcon(tone: UiTone) {
  return tone === "success"
    ? CheckCircleOutlineOutlined
    : tone === "error" || tone === "warning"
      ? ErrorOutlineOutlined
      : HourglassEmptyOutlined;
}

/** Inspector chrome uses the borderless, tinted glyph badge. The lifecycle
 * word stays available as its tooltip and accessible name, not a second pill. */
export function DesktopToolStatusBadge({ status }: { status: string }): React.JSX.Element {
  const tone = historyStatusTone(status);
  const running = status === "in_progress" || status === "pending";
  const Icon = historyStatusIcon(tone);
  return (
    <MicroBadge
      id={status}
      label={toolStatusLabel(status)}
      tone={tone}
      icon={running ? <LoadingMark tone={tone} size={10} decorative /> : <Icon />}
    />
  );
}

function toolColor(status: string): "default" | "primary" | "success" | "error" | "warning" {
  if (status === "completed") return "success";
  if (status === "failed") return "error";
  if (status === "in_progress" || status === "pending") return "primary";
  if (status === "interrupted") return "warning";
  return "default";
}
