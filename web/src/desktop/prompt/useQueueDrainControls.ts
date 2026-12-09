import { useRef, useState } from "react";
import {
  currentSessions,
  notify,
  requestSendQueued,
  setPaused,
  type QueuedMessage,
} from "../../store";
import { rt } from "../../store/state";
import { sameQueuedContent } from "../../store/types";
import { getRemoteQueueEditing, getQueueEditHoldId } from "../../queueEditingHold";
import { desktopCompositionActive } from "../commands/keyIntent";
import { deliveryCaption, requestPromptDelivery, usePromptDestination } from "./nonMainSend";
import type { PendingListProps } from "./usePendingListController";

function run(action: () => Promise<unknown>): void {
  void action().catch((error: unknown) =>
    notify(error instanceof Error ? error.message : "Message action failed."),
  );
}

export function editablePendingRow(row: QueuedMessage): boolean {
  return (
    !row.currentTurn && !row.schedule && row.status === undefined && !row.id.startsWith("opt-")
  );
}

export function queueDrainState(
  props: Pick<PendingListProps, "items" | "paused" | "status" | "activeEditId">,
  heldId: string | null = null,
) {
  const head = props.items.find((row) => !row.currentTurn);
  const editableHeadRow =
    head && editablePendingRow(head) && head.id !== props.activeEditId && head.id !== heldId
      ? head
      : undefined;
  return {
    label: props.paused ? "Drain paused" : "Auto-drain",
    stepRow:
      props.paused && props.status !== "busy" && props.status !== "starting"
        ? editableHeadRow
        : undefined,
  };
}

export function toggleQueueDrain(
  sessionId: string,
  paused: boolean,
  set: typeof setPaused = setPaused,
): void {
  set(sessionId, !paused);
}

/** Explicitly step the current head; never clear the pause bit or skip to a
 * later editable row if the actual head is held, failed or not yet synced. */
export function stepPausedQueueHead(
  sessionId: string,
  state: Parameters<typeof queueDrainState>[0],
  heldId: string | null,
  send: typeof requestSendQueued = requestSendQueued,
): Promise<void> | undefined {
  const head = queueDrainState(state, heldId).stepRow;
  return head ? send(sessionId, head.id) : undefined;
}

export function useQueueDrainControls(
  props: PendingListProps,
  connected: boolean,
  manual: { held: string | null; manual: React.RefObject<string | null> },
) {
  const { sessionId } = props;
  const destination = usePromptDestination();
  const togglePause = (): void => {
    const session = currentSessions().find((s) => s.id === sessionId);
    if (session && connected && !desktopCompositionActive())
      toggleQueueDrain(sessionId, !!session.paused);
  };
  const drain = queueDrainState(props, manual.held ?? manual.manual.current);
  const stepping = useRef(false);
  const [stepPending, setStepPending] = useState(false);
  const stepOne = (): void => {
    const session = rt.state.sessionsById.get(sessionId);
    if (
      !session ||
      !connected ||
      desktopCompositionActive() ||
      props.nextAgentContext ||
      stepping.current
    )
      return;
    const latestItems = rt.state.queues.get(sessionId) ?? [];
    const state = {
      ...props,
      status: session.status,
      paused: !!session.paused,
      items: latestItems,
    };
    const held = getRemoteQueueEditing(sessionId) ?? getQueueEditHoldId(sessionId);
    const liveHead = queueDrainState(state, held).stepRow;
    // A render of Step 1 authorizes the displayed head, not a replacement
    // installed by another terminal before this gesture reached the store.
    if (
      !drain.stepRow ||
      !liveHead ||
      liveHead.id !== drain.stepRow.id ||
      !sameQueuedContent(liveHead, drain.stepRow)
    )
      return;
    requestPromptDelivery(destination, {
      sessionId,
      text: liveHead.text,
      attachmentCount: liveHead.attachments.length,
      mode: deliveryCaption("step"),
      valid: () => {
        const current = rt.state.sessionsById.get(sessionId);
        const rows = rt.state.queues.get(sessionId) ?? [];
        const head = queueDrainState(
          { ...state, items: rows, paused: !!current?.paused, status: current?.status ?? "busy" },
          getRemoteQueueEditing(sessionId) ?? getQueueEditHoldId(sessionId),
        ).stepRow;
        return (
          !!head &&
          head.id === liveHead.id &&
          sameQueuedContent(head, liveHead) &&
          !stepping.current
        );
      },
      send: () => {
        stepping.current = true;
        setStepPending(true);
        run(async () => {
          try {
            await stepPausedQueueHead(sessionId, state, held);
          } finally {
            stepping.current = false;
            setStepPending(false);
          }
        });
      },
    });
  };
  return { drain, togglePause, stepOne, stepPending };
}
