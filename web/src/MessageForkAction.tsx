import { cssTint, tokenVar } from "./ui/themes/variables";
import { Box, Button, Tooltip } from "@mui/material";

import CallSplitOutlined from "@mui/icons-material/CallSplitOutlined";
import type { RenderItem } from "./derive";
import { requestNewFrom } from "./sessionSettingsOpen";
import { useForkEligible } from "./useTranscriptAuxStore";
import { UI_ICON, UI_TYPE, uiSize } from "./ui/tokens/designTokens";
import type { TurnForkPoint } from "./turnForkPoints";

/** Reusable Fork-from-here trigger. Renders either standalone (outlined pill)
 *  or inline inside the unified Desktop message hover action capsule. */
export function MessageForkButton({
  originSessionId,
  forkPoint,
  forkEligible: suppliedForkEligible,
  inline = false,
}: {
  originSessionId: string;
  forkPoint: TurnForkPoint;
  forkEligible?: boolean | undefined;
  inline?: boolean;
}): React.JSX.Element | null {
  const forkEligible = useForkEligible(originSessionId, suppliedForkEligible);
  if (!forkEligible) return null;

  return (
    <Tooltip title={`Fork from Turn ${String(forkPoint.turnNumber)}`}>
      <Button
        size="small"
        variant={inline ? "text" : "outlined"}
        color="inherit"
        data-fork-from-here
        data-desktop-transcript-stop="action"
        startIcon={<CallSplitOutlined />}
        onClick={(): void => {
          requestNewFrom(originSessionId, {
            itemKey: forkPoint.itemKey,
            messageId: forkPoint.messageId,
            beforeSeq: forkPoint.beforeSeq,
            turnNumber: forkPoint.turnNumber,
            promptPreview: forkPoint.promptPreview,
          });
        }}
        sx={(theme) => ({
          minWidth: 0,
          minHeight: uiSize(14.3),
          px: inline ? 0.75 : 0.85,
          py: 0,
          borderRadius: "999px",
          fontSize: UI_TYPE.xs,
          lineHeight: 1.2,
          color: "text.secondary",
          bgcolor: inline ? "transparent" : theme.palette.background.paper,
          borderColor: inline ? "transparent" : theme.palette.divider,
          boxShadow: inline ? "none" : theme.shadows[1],
          textTransform: "none",
          whiteSpace: "nowrap",
          "& .MuiButton-startIcon": { mr: 0.4 },
          "& .MuiButton-startIcon.MuiButton-icon > :nth-of-type(1)": { fontSize: UI_ICON.xs },
          "&:hover": {
            color: "primary.main",
            borderColor: inline ? "transparent" : cssTint(tokenVar("accent.solid"), 0.45),
            bgcolor: inline
              ? cssTint(tokenVar("accent.solid"), theme.palette.mode === "dark" ? 0.14 : 0.08)
              : theme.palette.background.paper,
          },
        })}
      >
        Fork from here
      </Button>
    </Tooltip>
  );
}

/** Zero-height Desktop hover affordance straddling the bottom-right corner of
 *  a completed turn-final assistant response. Opens Replace or fork already
 *  targeted at this turn so the reader can confirm and pick options without
 *  cluttering the transcript or risking accidental one-click forks.
 *  Uses opacity (not visibility: hidden) so keyboard Tab stops can focus it
 *  and reveal the bar via :focus-within. */
export function MessageForkAction({
  originSessionId,
  forkPoint,
  forkEligible: suppliedForkEligible,
}: {
  originSessionId: string;
  forkPoint: TurnForkPoint;
  forkEligible?: boolean | undefined;
}): React.JSX.Element | null {
  const forkEligible = useForkEligible(originSessionId, suppliedForkEligible);
  if (!forkEligible) return null;

  return (
    <Box
      data-message-fork-bar
      sx={{
        position: "absolute",
        right: 10,
        bottom: -11,
        zIndex: 1,
        opacity: 0,
        pointerEvents: "none",
        transition: "opacity 120ms ease",
        ".cowboy-msg-wrap:hover &, .cowboy-msg-wrap:focus-within &": {
          opacity: 1,
          pointerEvents: "auto",
        },
      }}
    >
      <MessageForkButton originSessionId={originSessionId} forkPoint={forkPoint} forkEligible={forkEligible} />
    </Box>
  );
}

/** Wraps a completed turn-final assistant MessageBubble with a zero-height
 *  Desktop hover trigger. Mobile keeps the reading transcript completely free
 *  of inline fork chrome — turn-point forking lives in Replace or fork. */
export function MessageWithFork({
  item,
  sessionId,
  streaming,
  desktop,
  forkPoint,
  forkEligible: suppliedForkEligible,
  children,
}: {
  item: Extract<RenderItem, { kind: "message" }>;
  sessionId: string;
  streaming: boolean;
  desktop: boolean;
  forkPoint?: TurnForkPoint | undefined;
  forkEligible?: boolean | undefined;
  children: React.JSX.Element;
}): React.JSX.Element {
  if (!desktop || item.role !== "assistant" || streaming || !forkPoint) return children;
  return (
    <Box className="cowboy-msg-wrap" sx={{ position: "relative", width: "100%", maxWidth: "100%" }}>
      {children}
      <MessageForkAction originSessionId={sessionId} forkPoint={forkPoint} forkEligible={suppliedForkEligible} />
    </Box>
  );
}
