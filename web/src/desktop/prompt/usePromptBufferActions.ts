import { deliveryDiagnostic } from "../../deliveryUiTelemetry";
import { useLayoutEffect, useRef, useState } from "react";
import type { Attachment } from "../../attachments";
import type { DeliveryTarget } from "../../currentTurnDelivery";
import { cachedDeliveryOptions, readDeliveryOptionsRetrying } from "../../deliveryPolicy";
import type { Delivery } from "../../protocol";
import { getConfirmedQueueEditHold } from "../../queueEditingHold";
import {
  currentTurnPrompt,
  notify,
  reorderQueue,
  requestSendQueued,
  waitForPendingEdit,
  wrapUpQueued,
  type QueuedMessage,
} from "../../store";
import type { DesktopPendingBufferHandle } from "../DesktopPendingBufferEditor";
import {
  type DesktopBufferActionsArgs,
  type NewPromptCallbacks,
  type PinnedDeliverySource,
  useDesktopBufferActions,
} from "../useDesktopBufferActions";
import { desktopCompositionActive } from "../commands/keyIntent";
import type { PromptDeliveryRequest } from "./usePromptSendController";

export interface V4NewPromptCallbacks extends NewPromptCallbacks {
  /** DesktopComposer supplies guarded direct delivery; legacy consumers of
   * the shared ComposerDesktopWorkbench still use their existing callbacks. */
  onDeliver?: (request: PromptDeliveryRequest) => boolean;
  onFork?: (() => void) | undefined;
  hasUnsentPrompt?: boolean;
  getDraftVersion?: () => object;
  onCompositionStart?: (() => void) | undefined;
  onCompositionEnd?: (() => void) | undefined;
}

type DeliveryChoice = Delivery | "steer" | "wrap_up" | "pause";
interface PendingCapture {
  handle: DesktopPendingBufferHandle;
  revision: number;
  text: string;
  attachments: Attachment[];
  row: QueuedMessage | null;
  kind: "queued";
  cmid?: string | undefined;
}

/** Capture mutable metadata, sharing immutable string payloads. */
export function clonePendingAttachments(attachments: readonly Attachment[]): Attachment[] {
  return attachments.map((attachment) => ({
    ...attachment,
    block: {
      ...attachment.block,
      ...(attachment.block.resource && typeof attachment.block.resource === "object"
        ? { resource: { ...attachment.block.resource } }
        : {}),
    },
  }));
}

function capturePending(args: DesktopBufferActionsArgs): PendingCapture | null {
  const { activeBuffer, pendingRef, resolvedRow } = args;
  const handle = pendingRef.current;
  if (
    activeBuffer.kind !== "queued" ||
    !handle?.isSendable() ||
    handle.isEncoding() ||
    handle.editor()?.isComposing?.() ||
    desktopCompositionActive()
  )
    return null;
  if (!resolvedRow) {
    deliveryDiagnostic("draft", args.sessionId, "anomaly.source_vanished", { mode: activeBuffer.kind }, "anomaly");
    return null;
  }
  return {
    handle,
    revision: handle.revision(),
    text: handle.getText(),
    attachments: clonePendingAttachments(handle.getAttachments()),
    kind: activeBuffer.kind,
    row: resolvedRow,
    cmid: activeBuffer.cmid,
  };
}

function stillOwnsPending(args: DesktopBufferActionsArgs, capture: PendingCapture): boolean {
  return (
    args.pendingRef.current === capture.handle &&
    capture.handle.revision() === capture.revision &&
    !capture.handle.editor()?.isComposing?.()
  );
}

async function saveCapturedRow(
  args: DesktopBufferActionsArgs,
  capture: PendingCapture,
): Promise<QueuedMessage | null> {
  if (!(await capture.handle.save({ silent: true })) || !stillOwnsPending(args, capture))
    return null;
  const row = capture.row;
  if (!row) throw new Error("This queued message is no longer available.");
  if (!row.id.startsWith("opt-")) await waitForPendingEdit(args.sessionId, row.id);
  return stillOwnsPending(args, capture) ? row : null;
}

async function deliverCapturedRow(
  args: DesktopBufferActionsArgs,
  capture: PendingCapture,
  mode: DeliveryChoice,
  target: DeliveryTarget | undefined,
  nextCheckpoint: boolean,
): Promise<boolean> {
  const { sessionId } = args;
  const row = await saveCapturedRow(args, capture);
  if (!row) return false;
  if (mode === "steer" || mode === "wrap_up") {
    // Resolve admission against the exact turn (captured before save). A
    // current-turn operation is never retargeted if its worker has moved on.
    const options = await readDeliveryOptionsRetrying(sessionId);
    if (
      !target ||
      !options.target ||
      target.worker_epoch !== options.target.worker_epoch ||
      target.turn_id !== options.target.turn_id
    )
      throw new Error("The active turn changed. Review this message before sending.");
    if (!stillOwnsPending(args, capture)) return false;
    if (mode === "steer") {
      if (!options.steer || (nextCheckpoint && !options.controls.next_checkpoint))
        throw new Error("Steer is unavailable.");
      await currentTurnPrompt(
        sessionId,
        capture.text,
        capture.attachments,
        target,
        nextCheckpoint,
        { kind: "queued", id: row.id },
      );
    } else {
      if (!options.wrap_up_steering || options.paused) throw new Error("Wrap up is unavailable.");
      const hold = getConfirmedQueueEditHold(sessionId);
      const editingToken = hold?.id === row.id ? hold.token : undefined;
      await wrapUpQueued(sessionId, row.id, target, editingToken);
    }
  } else {
    if (mode === "front")
      reorderQueue(sessionId, [
        row.id,
        ...args.queue.filter((m) => m.id !== row.id && !m.currentTurn).map((m) => m.id),
      ]);
    else if (args.status !== "busy" && args.status !== "starting" && !args.paused)
      await requestSendQueued(sessionId, row.id);
    // Send is always next-turn delivery while a turn runs. This row already owns its position;
    // committing edits and releasing its hold is the correct send operation.
  }
  return true;
}

interface PickerSource {
  source: PinnedDeliverySource;
  anchor: HTMLElement;
  pending: PendingCapture | null;
  newText: string;
  newDraftVersion?: object | undefined;
}

export function v4ToolbarPresentation(
  base: ReturnType<typeof useDesktopBufferActions>["toolbarPresentation"],
  args: DesktopBufferActionsArgs,
  delivering: boolean,
) {
  const { activeBuffer } = args;
  return {
    ...base,
    ...(activeBuffer.kind === "queued"
      ? {
          primaryAction: "submit" as const,
          sendIconKind: "send" as const,
          sendDescription:
            args.status === "busy" || args.status === "starting" || args.paused
              ? "Save changes · stays queued for the next turn"
              : "Save changes and send queued message",
          sendLabel:
            args.status === "busy" || args.status === "starting" || args.paused
              ? ("Queue" as const)
              : ("Send" as const),
        }
      : {}),
    canForce: activeBuffer.kind !== "draft" && base.sendable && !base.pending && !delivering,
    pending: base.pending || delivering,
    progress: base.progress || delivering,
  };
}

export function usePromptBufferActions(
  args: DesktopBufferActionsArgs & { newPrompt: V4NewPromptCallbacks },
) {
  const base = useDesktopBufferActions(args);
  const { activeBuffer, newPrompt, pendingRef, sendButtonRef, closingRef } = args;
  const [picker, setPicker] = useState<PickerSource | null>(null);
  const [discard, setDiscard] = useState<DesktopPendingBufferHandle | null>(null);
  const [delivering, setDelivering] = useState(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = (
    mode: DeliveryChoice,
    target?: DeliveryTarget,
    nextCheckpoint = false,
    alreadyCaptured?: PendingCapture | null,
  ): void => {
    if (closingRef.current || desktopCompositionActive()) return;
    if (activeBuffer.kind === "new") {
      if (newPrompt.onDeliver) {
        newPrompt.onDeliver({
          mode:
            mode === "back"
              ? "send"
              : mode === "pause"
                ? "send_and_pause"
                : mode === "steer" && nextCheckpoint
                  ? "tool_boundary"
                  : mode,
          target,
        });
      } else if (mode === "back") newPrompt.onSubmit();
      else if (mode === "front") newPrompt.onJumpFront();
      else newPrompt.onCurrentTurn();
      return;
    }
    if (activeBuffer.kind !== "queued") return;
    const capture = alreadyCaptured ?? capturePending(args);
    if (!capture || !stillOwnsPending(args, capture)) return;
    const cached = cachedDeliveryOptions(args.sessionId)?.target ?? undefined;
    // Capture payload AND the last known target before the first await. If no
    // policy has arrived yet, read once immediately rather than after saving.
    const targetPromise =
      mode === "steer" || mode === "wrap_up"
        ? (target ??
          cached ??
          readDeliveryOptionsRetrying(args.sessionId).then(
            (options) => options.target ?? undefined,
          ))
        : undefined;
    closingRef.current = true;
    setDelivering(true);
    void Promise.resolve(targetPromise)
      .then((capturedTarget) =>
        deliverCapturedRow(args, capture, mode, capturedTarget, nextCheckpoint),
      )
      .then((accepted) => {
        if (accepted && mounted.current && stillOwnsPending(args, capture)) {
          capture.handle.discard();
          args.onCloseBuffer();
        }
      })
      .catch((error: unknown) =>
        notify(error instanceof Error ? error.message : "Delivery failed."),
      )
      .finally(() => {
        closingRef.current = false;
        if (mounted.current) setDelivering(false);
      });
  };
  const handleForce = (): void => {
    if (closingRef.current || desktopCompositionActive() || activeBuffer.kind === "draft") return;
    if (activeBuffer.kind === "new" && (!newPrompt.sendable || newPrompt.pending)) return;
    if (activeBuffer.kind === "new" && !newPrompt.onDeliver) {
      newPrompt.onForce();
      return;
    }
    const anchor = sendButtonRef.current;
    const pending = capturePending(args);
    if (!anchor || (activeBuffer.kind !== "new" && (!pending || pending.handle.isSaving()))) return;
    // The exceptional-width row can scroll as a whole. Keyboard delivery
    // must anchor to the same visible Send edge as a pointer activation.
    anchor.scrollIntoView({ block: "nearest", inline: "nearest" });
    setPicker({
      anchor,
      source: { kind: activeBuffer.kind, row: args.resolvedRow },
      pending,
      newText: newPrompt.getText(),
      newDraftVersion: newPrompt.getDraftVersion?.(),
    });
  };
  const deliverBuffer = (
    mode: DeliveryChoice,
    target?: DeliveryTarget,
    nextCheckpoint = false,
  ): void => {
    const source = picker;
    setPicker(null);
    if (
      !source ||
      source.source.kind !== activeBuffer.kind ||
      (source.pending
        ? !stillOwnsPending(args, source.pending)
        : source.newText !== newPrompt.getText() ||
          source.newDraftVersion !== newPrompt.getDraftVersion?.())
    )
      return;
    run(mode, target, nextCheckpoint, source.pending);
  };
  const handleDiscard = (): void => {
    if (pendingRef.current && !closingRef.current) setDiscard(pendingRef.current);
  };
  const confirmDiscard = (): void => {
    if (discard && pendingRef.current === discard && !closingRef.current) base.handleDiscard();
    setDiscard(null);
  };
  return {
    ...base,
    handleEscape: () => {
      if (!closingRef.current && !desktopCompositionActive()) base.handleEscape();
    },
    deliveryAnchor: picker?.anchor ?? null,
    pinnedDeliverySource: picker?.source ?? null,
    closeDelivery: () => setPicker(null),
    deliverBuffer,
    onStop: () => {
      setPicker(null);
      args.onOpenStop();
    },
    handleForce,
    handleSubmit: () => activeBuffer.kind === "draft" ? base.handleSaveAndClose() : handleForce(),
    handleCurrentTurn: () => run("steer"),
    handleJumpFront: () => run("front"),
    handleDiscard,
    discardOpen: discard !== null,
    closeDiscard: () => setDiscard(null),
    confirmDiscard,
    toolbarPresentation: v4ToolbarPresentation(base.toolbarPresentation, args, delivering),
  };
}
