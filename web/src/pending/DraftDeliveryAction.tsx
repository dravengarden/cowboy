import { Send } from "@mui/icons-material";
import { IconButton, Tooltip } from "@mui/material";
import { useRef, useState } from "react";
import type { DeliveryTarget } from "../currentTurnDelivery";
import { DeliveryPicker } from "../DeliveryPicker";
import { NetworkIconButton, useNetworkActionState } from "../NetworkActionFeedback";
import type { Status } from "../protocol";
import { isCurrentContextReady } from "../sessionContext";
import type { QueuedMessage } from "../store/types";
import { cancelTurn, usePendingDeliveryActionState } from "../useDeliveryAndQueueStore";
import { useMachineWait } from "../useOutgoingQueue";
import { useReliableTouchTap } from "../useReliableTouchTap";
import { useAnnouncedSessionContext } from "../useSessionContextCueController";
import { isOwnerAuthoredRow } from "../wrapUpDelivery";
import { deliverListedDraft, type StagedDeliveryChoice } from "./stagedRowDelivery";

export function DraftDeliveryAction({
  desktop,
  dispatchable,
  sessionId,
  message,
  status,
}: {
  desktop: boolean;
  dispatchable: boolean;
  sessionId: string;
  message: QueuedMessage;
  status: Status;
}): React.JSX.Element {
  const [delivery, setDelivery] = useState<{ anchor: HTMLElement; row: QueuedMessage } | null>(
    null,
  );
  const anchorRef = useRef<HTMLButtonElement>(null);
  const { queueCount, queuePaused, queueSteerCapable, queueWrapUpCapable, queueConnected } =
    usePendingDeliveryActionState(sessionId);
  const contextReady = isCurrentContextReady(useAnnouncedSessionContext(sessionId));
  const machineWait = useMachineWait(sessionId);
  const feedback = useNetworkActionState();
  const inFlight = useRef(false);
  const deliver = async (
    row: QueuedMessage,
    mode: StagedDeliveryChoice,
    target?: DeliveryTarget,
    checkpoint = false,
  ): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await deliverListedDraft(sessionId, row, mode, target, checkpoint);
    } finally {
      inFlight.current = false;
    }
  };
  const close = () => setDelivery(null);
  const open = () => {
    if (anchorRef.current && !inFlight.current && !feedback.pending)
      setDelivery({ anchor: anchorRef.current, row: message });
  };
  const tap = useReliableTouchTap<HTMLButtonElement>(open);
  const choose = (mode: StagedDeliveryChoice, target?: DeliveryTarget, checkpoint = false) => {
    close();
    if (delivery) void feedback.run(() => deliver(delivery.row, mode, target, checkpoint));
  };
  // Mobile sends in one tap only when there is no ordering choice to make.
  // The durable activation can still be recorded while disconnected.
  const direct =
    !desktop && dispatchable && !queuePaused && queueCount === 0 && contextReady && !delivery;
  const wait = !queueConnected
    ? "Send when connection returns"
    : machineWait === null
      ? "Send now"
      : `Send when it reconnects · ${machineWait}`;
  const disallowSteer =
    !queueConnected || !queueSteerCapable || !contextReady || machineWait !== null;
  return (
    <>
      {direct ? (
        <Tooltip title={wait}>
          <NetworkIconButton
            data-desktop-item-action="default"
            size="small"
            color="primary"
            aria-label="Send draft"
            reliableTouch={!desktop}
            sx={!desktop ? { minWidth: 44, minHeight: 44 } : undefined}
            disabled={feedback.pending}
            networkAction={() => deliver(message, "back")}
          >
            <Send fontSize="small" />
          </NetworkIconButton>
        </Tooltip>
      ) : (
        <Tooltip title="Deliver draft…">
          <IconButton
            ref={anchorRef}
            data-desktop-item-action="default"
            size="small"
            color="primary"
            aria-label="Deliver draft…"
            aria-haspopup="menu"
            aria-expanded={delivery !== null}
            sx={!desktop ? { minWidth: 44, minHeight: 44 } : undefined}
            disabled={feedback.pending}
            aria-busy={feedback.pending || undefined}
            {...(desktop ? { onClick: open } : tap)}
          >
            <Send fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {delivery && (
        <DeliveryPicker
          sessionId={sessionId}
          anchor={delivery.anchor}
          busy={status === "busy"}
          paused={queuePaused}
          queueCount={queueCount}
          stagedDraft
          desktopLifecycle={desktop}
          idleReady={queueConnected && dispatchable && contextReady}
          steerReady={!disallowSteer && status === "busy"}
          disallowSteer={disallowSteer}
          wrapUpReady={
            queueConnected &&
            status === "busy" &&
            !queueSteerCapable &&
            queueWrapUpCapable &&
            !queuePaused &&
            contextReady
          }
          contextReady={contextReady}
          ownerAuthored={isOwnerAuthoredRow(delivery.row)}
          onClose={close}
          onNextTurn={() => choose("back")}
          onQueueFront={() => choose("front")}
          onSteer={(target, checkpoint) => choose("steer", target, checkpoint)}
          onWrapUp={(target) => choose("wrap_up", target)}
          onSendAndPause={() => choose("pause")}
          onStop={() => {
            close();
            if (desktop) {
              void import("../desktop/prompt/usePromptSessionActions").then(
                ({ requestPromptStop }) => requestPromptStop(sessionId),
              );
            } else cancelTurn(sessionId);
          }}
        />
      )}
    </>
  );
}
