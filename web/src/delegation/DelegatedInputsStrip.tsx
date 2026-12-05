import { alpha, Box, ButtonBase, Typography } from "@mui/material";
import ChevronRight from "@mui/icons-material/ChevronRight";
import ExpandMore from "@mui/icons-material/ExpandMore";
import PendingActionsOutlined from "@mui/icons-material/PendingActionsOutlined";
import { type ReactNode, useState } from "react";
import { haptic } from "../haptic";
import {
  mobileComposerPanelFrameSx,
  mobileComposerPanelHeaderMinHeight,
} from "../mobileComposerPrimitives";
import { desktopSize } from "../surface/desktopSize";
import { DelegatedInputRows } from "../transcript/DelegatedInputRows";
import { type DelegatedInput, delegatedInputsHeadline } from "./delegatedInputsModel";
import { openDelegatedTask, useDelegatedInputs } from "./useDelegatedInputs";

/** "N sub-tasks need your input" above the composer, in the Queue/Drafts
 *  panel family: a one-line header that expands to the same rows the
 *  transcript shows under the delegated-task line. Paint-only chrome (no
 *  transform, blur or shadow): the Mobile composer rides the swipe peek. */
export function DelegatedInputsStripView({
  inputs,
  desktop,
  expanded,
  onToggle,
  rows,
}: {
  inputs: readonly DelegatedInput[];
  desktop: boolean;
  expanded: boolean;
  onToggle: () => void;
  rows: ReactNode;
}): React.JSX.Element {
  const headline = delegatedInputsHeadline(inputs);
  const requests = inputs.length;
  const tasks = new Set(inputs.map((entry) => entry.input.child)).size;
  return (
    <Box
      data-delegated-inputs-strip={desktop ? "desktop" : "mobile"}
      data-composer-stack-slot={desktop ? undefined : "inputs"}
      data-mobile-input-context={desktop ? undefined : "inputs"}
      sx={(t) => ({
        flexShrink: 0,
        minWidth: 0,
        ...(desktop
          ? { borderBottom: 1, borderColor: "divider", bgcolor: alpha(t.palette.warning.main, 0.06) }
          : {
            ...mobileComposerPanelFrameSx,
            bgcolor: alpha(t.palette.warning.main, t.palette.mode === "dark" ? 0.14 : 0.1),
          }),
      })}
    >
      <ButtonBase
        disableRipple
        aria-expanded={expanded}
        aria-label={`${headline}. ${expanded ? "Collapse" : "Expand"}`}
        onClick={(): void => {
          haptic();
          onToggle();
        }}
        sx={{
          width: "100%",
          minHeight: desktop ? desktopSize(32) : mobileComposerPanelHeaderMinHeight,
          justifyContent: "flex-start",
          textAlign: "left",
          gap: 0.75,
          pl: desktop ? 0.5 : 0.5,
          pr: 1,
          touchAction: "manipulation",
          "&:active": { bgcolor: "action.hover" },
          ...(desktop && { "&:hover": { bgcolor: "action.hover" } }),
        }}
      >
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: desktop ? desktopSize(24) : 28,
            height: desktop ? desktopSize(24) : 28,
            color: "text.secondary",
            flexShrink: 0,
          }}
        >
          {expanded ? <ExpandMore fontSize="small" /> : <ChevronRight fontSize="small" />}
        </Box>
        <PendingActionsOutlined sx={{ fontSize: "1.1rem", color: "warning.main", flexShrink: 0 }} />
        <Typography variant="caption" noWrap sx={{ fontWeight: 600, minWidth: 0 }}>
          {headline}
        </Typography>
        {requests > tasks && (
          <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
            · {requests} requests
          </Typography>
        )}
      </ButtonBase>
      {expanded && (
        <Box
          data-delegated-inputs-strip-rows
          sx={{
            borderTop: 1,
            borderColor: "divider",
            maxHeight: desktop ? "min(40vh, 360px)" : "min(45vh, 420px)",
            overflowY: "auto",
            overscrollBehavior: "contain",
          }}
        >
          {rows}
        </Box>
      )}
    </Box>
  );
}

export function DelegatedInputsStrip({
  sessionId,
  desktop,
}: {
  sessionId: string;
  desktop: boolean;
}): React.JSX.Element | null {
  const inputs = useDelegatedInputs(sessionId);
  // Per session: another session's strip opens collapsed.
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  if (inputs.length === 0) return null;
  const expanded = expandedFor === sessionId;
  return (
    <DelegatedInputsStripView
      inputs={inputs}
      desktop={desktop}
      expanded={expanded}
      onToggle={(): void => setExpandedFor(expanded ? null : sessionId)}
      rows={<DelegatedInputRows inputs={inputs} variant="flat" onOpenTask={openDelegatedTask} />}
    />
  );
}
