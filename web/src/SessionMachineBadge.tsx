import { cssTint, tokenVar } from "./ui/themes/variables";
import { uiSize, UI_TYPE } from "./ui/tokens/designTokens";
import Chip from "@mui/material/Chip";
import WarningAmberOutlined from "@mui/icons-material/WarningAmberOutlined";

import type { SessionMeta } from "./protocol";
import { sessionExecution, sessionMachinePresentation } from "./sessionExecution";
import { useReliableTouchTap } from "./useReliableTouchTap";
import { HintTooltip } from "./HintTooltip";
import { StatusDiagnosticWidget } from "./ui/tooltip";

export function SessionMachineBadge({
  session,
  onInfo,
  compact = false,
}: {
  session: SessionMeta;
  /** Without it the badge is a passive label, e.g. inside a picker row. */
  onInfo?: () => void;
  /** Sized for the subtitle line beside the project, not the title line. */
  compact?: boolean;
}) {
  const machine = sessionMachinePresentation(session);
  const tap = useReliableTouchTap<HTMLDivElement>(onInfo ?? (() => {}));
  if (!machine.visible) return null;
  const execution = sessionExecution(session);
  return (
    <HintTooltip
      title={machine.description}
      density="card"
      widget={
        <StatusDiagnosticWidget
          title={
            machine.unavailable
              ? "Execution environment unavailable"
              : machine.remote
                ? "Remote execution"
                : "Machine placement"
          }
          tone={machine.unavailable ? "warning" : "info"}
          node={session.machine_id ?? "local"}
          reason={machine.unavailable ? "Execution environment is not available" : undefined}
          rows={[
            { label: "Route", value: machine.label },
            { label: "Environment", value: execution.state },
            ...(execution.state !== "unavailable" && execution.machineId
              ? [{ label: "Files and commands", value: execution.machineId }]
              : []),
          ]}
        />
      }
    >
      <Chip
        size="small"
        label={machine.label}
        aria-label={machine.description}
        variant="filled"
        color={machine.unavailable ? "warning" : "default"}
        icon={machine.unavailable ? <WarningAmberOutlined /> : undefined}
        {...(onInfo && {
          onPointerDown: tap.onPointerDown,
          onPointerMove: tap.onPointerMove,
          onPointerUp: tap.onPointerUp,
          onPointerCancel: tap.onPointerCancel,
          onClick: (event: React.MouseEvent<HTMLDivElement>) => {
            event.stopPropagation();
            tap.onClick(event);
          },
          onKeyDown: (event: React.KeyboardEvent) => event.stopPropagation(),
        })}
        sx={{
          height: compact ? uiSize(18) : uiSize(20),
          flexShrink: 0,
          maxWidth: machine.remote ? "12rem" : "8rem",
          fontSize: UI_TYPE.xs,
          boxShadow: "none",
          // Keep the former outline's box metrics while painting the same
          // quiet filled material as Calls placement badges.
          border: "1px solid transparent",
          color: machine.unavailable ? "warning.main" : "text.secondary",
          bgcolor: (theme) =>
            cssTint(
              machine.unavailable ? tokenVar("status.warning.solid") : tokenVar("text.secondary"),
              theme.palette.mode === "dark" ? 0.22 : 0.14,
            ),
          "& .MuiChip-icon": {
            fontSize: compact ? uiSize(12) : uiSize(14),
            width: "1em",
            height: "1em",
            ml: uiSize(4),
            mr: uiSize(-3),
            color: "inherit",
          },
          "&:active, &.Mui-focusVisible": { boxShadow: "none" },
          "& .MuiChip-label": {
            px: compact ? uiSize(6) : uiSize(8),
            overflow: "hidden",
            textOverflow: "ellipsis",
          },
        }}
      />
    </HintTooltip>
  );
}
