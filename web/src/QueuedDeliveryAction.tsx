import { Send } from "@mui/icons-material";
import { IconButton, Tooltip } from "@mui/material";
import { useState } from "react";
import type { DeliveryTarget } from "./currentTurnDelivery";
import { DeliveryPicker } from "./DeliveryPicker";
import { NetworkIconButton } from "./NetworkActionFeedback";
import type { Status } from "./protocol";
import { isCurrentContextReady } from "./sessionContext";
import { useAnnouncedSessionContext } from "./SessionContextCue";
import {
  cancelTurn,
  currentTurnPrompt,
  notify,
  type QueuedMessage,
  removeQueued,
  requestSendQueued,
  setQueueEditing,
  useQueuedDeliveryActionState,
  wrapUpQueued,
} from "./useDeliveryAndQueueStore";
import { getQueueEditHoldId } from "./queueEditingHold";
import { isOwnerAuthoredRow } from "./wrapUpDelivery";
import { useMachineWait } from "./useOutgoingQueue";

export function QueuedDeliveryAction({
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
  const [deliveryAnchor, setDeliveryAnchor] = useState<HTMLElement | null>(null);
  const {
    queuedAhead,
    queuePaused,
    queueSteerCapable,
    queueWrapUpCapable,
    queueConnected,
  } = useQueuedDeliveryActionState(sessionId, message.id);
  const disallowSteer = !queueSteerCapable;
  const sessionContext = useAnnouncedSessionContext(sessionId);
  const currentContextReady = isCurrentContextReady(sessionContext);
  const ownerAuthored = isOwnerAuthoredRow(message);
  const machineWait = useMachineWait(sessionId);
  const wrapUpRow = (target: DeliveryTarget | undefined): void => {
    setDeliveryAnchor(null);
    void wrapUpQueued(sessionId, message.id, target)
      .then((result) => {
        if (result.hinted) notify("Asked agent to wrap up — runs next", "info");
      })
      .catch((error: Error) => notify(error.message));
  };
  const steerQueued = (target: DeliveryTarget | undefined, nextCheckpoint = false): void => {
    setDeliveryAnchor(null);
    const prevHold = getQueueEditHoldId(sessionId);
    // Hold auto-drain while steering so the queued original cannot race and double-send.
    if (prevHold === null) setQueueEditing(sessionId, message.id);
    // Current-turn delivery persists the message before removing the queued original.
    void currentTurnPrompt(sessionId, message.text, message.attachments, target, nextCheckpoint)
      .then(() => removeQueued(sessionId, message.id))
      .catch((error: Error) => notify(error.message))
      .finally(() => {
        if (prevHold === null && getQueueEditHoldId(sessionId) === message.id) {
          setQueueEditing(sessionId, null);
        }
      });
  };

  const primary = dispatchable && machineWait !== null ? (
    // The Hub refuses a send-now while the session's Machine is away; say so
    // instead of a click that only bounces back with a toast.
    <Tooltip title={`${machineWait} · it stays queued`}>
      <span>
        <IconButton
          data-desktop-item-action="default"
          size="small"
          color="primary"
          aria-label="send now (waiting for Machine)"
          disabled
        >
          <Send fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
  ) : dispatchable ? (
    <Tooltip title="Send now">
      <NetworkIconButton
        data-desktop-item-action="default"
        size="small"
        color="primary"
        aria-label="send now"
        reliableTouch={!desktop}
        networkAction={() => requestSendQueued(sessionId, message.id)}
      >
        <Send fontSize="small" />
      </NetworkIconButton>
    </Tooltip>
  ) : (
    <Tooltip
      title={queueWrapUpCapable && !queueSteerCapable
        ? "Send: Ask agent to wrap up, or run it first"
        : "Send: Steer into the current turn, or run it first"}
    >
      <IconButton
        data-desktop-item-action="default"
        size="small"
        color="primary"
        aria-label="send now"
        aria-haspopup="menu"
        aria-expanded={deliveryAnchor !== null}
        onClick={(event): void => setDeliveryAnchor(event.currentTarget)}
      >
        <Send fontSize="small" />
      </IconButton>
    </Tooltip>
  );

  return (
    <>
      {primary}
      {deliveryAnchor && (
        <DeliveryPicker
          sessionId={sessionId}
          anchor={deliveryAnchor}
          busy={status === "busy"}
          steerReady={queueConnected && status === "busy" && queueSteerCapable}
          wrapUpReady={queueConnected && status === "busy" && !queueSteerCapable && queueWrapUpCapable && !queuePaused && currentContextReady}
          contextReady={currentContextReady}
          ownerAuthored={ownerAuthored}
          disallowSteer={disallowSteer}
          paused={queuePaused}
          queueCount={queuedAhead}
          queued
          onClose={(): void => setDeliveryAnchor(null)}
          onNextTurn={(): void => setDeliveryAnchor(null)}
          onQueueFront={(): void => {
            setDeliveryAnchor(null);
            void requestSendQueued(sessionId, message.id).catch((error: Error) =>
              notify(error.message),
            );
          }}
          onSteer={steerQueued}
          onWrapUp={wrapUpRow}
          onSendAndPause={(): void => setDeliveryAnchor(null)}
          onStop={(): void => {
            setDeliveryAnchor(null);
            cancelTurn(sessionId);
          }}
        />
      )}
    </>
  );
}
