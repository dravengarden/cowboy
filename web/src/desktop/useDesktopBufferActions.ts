import { type MutableRefObject, type RefObject, useCallback } from "react";
import type { Status } from "../protocol";
import {
  notify,
  type QueuedMessage,
  waitForPendingEdit,
} from "../store";
import type { DesktopPendingBufferHandle } from "./DesktopPendingBufferEditor";
import type { DesktopPromptBuffer } from "./promptBuffer";

export interface NewPromptCallbacks {
  sendable: boolean;
  canInsert: boolean;
  canJumpFront: boolean;
  canForce: boolean;
  canCurrentTurn: boolean;
  pending: boolean;
  progress: boolean;
  sendLabel: "Send" | "Send & switch" | "Queue" | "Send…" | "Enqueue";
  sendDescription: string;
  unavailableReason: string;
  onAttach: () => void;
  onJumpFront: () => void;
  onForce: () => void;
  onCurrentTurn: () => void;
  onSubmit: () => void;
  getText: () => string;
}

export interface DesktopBufferActionsArgs {
  sessionId: string;
  status: Status;
  paused: boolean;
  serverConnected: boolean;
  queue: readonly QueuedMessage[];
  activeBuffer: DesktopPromptBuffer;
  resolvedRow: QueuedMessage | null;
  pendingRef: RefObject<DesktopPendingBufferHandle | null>;
  sendButtonRef: RefObject<HTMLButtonElement | null>;
  bufferMeta: {
    sendable: boolean;
    dirty: boolean;
    saving: boolean;
    scheduled: boolean;
  };
  newPrompt: NewPromptCallbacks;
  onCloseBuffer: (focusTarget?: { kind: "queued" | "draft"; id: string }) => void;
  onOpenStop: () => void;
  closingRef: MutableRefObject<boolean>;
}

async function saveAndConfirmRow(
  sessionId: string,
  handle: DesktopPendingBufferHandle,
  row: QueuedMessage | null,
): Promise<boolean> {
  if (!(await handle.save({ silent: true }))) return false;
  if (row && !row.id.startsWith("opt-")) {
    await waitForPendingEdit(sessionId, row.id);
  }
  return true;
}

export function buildToolbarPresentation(
  args: Pick<
    DesktopBufferActionsArgs,
    "activeBuffer" | "resolvedRow" | "bufferMeta" | "queue" | "newPrompt"
  >,
  _busy: boolean,
) {
  const { activeBuffer, bufferMeta, queue, newPrompt } = args;
  if (activeBuffer.kind === "new") {
    return {
      primaryAction: "submit" as const,
      sendLabel: newPrompt.sendLabel,
      sendIconKind: undefined as "check" | "send" | undefined,
      sendDescription: newPrompt.sendDescription,
      canSave: false,
      canJumpFront: newPrompt.canJumpFront,
      canForce: newPrompt.canForce,
      sendable: newPrompt.sendable,
      pending: newPrompt.pending,
      progress: newPrompt.progress,
    };
  }
  if (activeBuffer.kind === "queued") {
    return {
      primaryAction: "save" as const,
      sendLabel: "Save" as const,
      sendIconKind: "check" as const,
      sendDescription: "Save changes, preserve queue position, and release hold",
      canSave: bufferMeta.sendable,
      canJumpFront: queue.length > 1,
      canForce: true,
      sendable: bufferMeta.sendable,
      pending: bufferMeta.saving,
      progress: bufferMeta.saving,
    };
  }
  return {
    primaryAction: "save" as const,
    sendLabel: "Save" as const,
    sendIconKind: "check" as const,
    sendDescription: "Save changes to recovered draft",
    canSave: !bufferMeta.scheduled && bufferMeta.sendable,
    canJumpFront: false,
    canForce: false,
    sendable: !bufferMeta.scheduled && bufferMeta.sendable,
    pending: bufferMeta.saving,
    progress: bufferMeta.saving,
  };
}

function useBufferCloseActions(
  args: DesktopBufferActionsArgs,
  closeTarget: () => { kind: "queued" | "draft"; id: string } | undefined,
) {
  const { sessionId, activeBuffer, resolvedRow, pendingRef, bufferMeta, onCloseBuffer, closingRef } = args;
  const isNew = activeBuffer.kind === "new";

  const handleEscape = useCallback((): void => {
    if (isNew) return;
    const handle = pendingRef.current;
    if (!handle) {
      onCloseBuffer(closeTarget());
      return;
    }
    // Never discard an edit whose attachment is still encoding or hydrating.
    if (handle.isEncoding()) {
      notify("Waiting for attachment to finish encoding…", "info");
      return;
    }
    if (activeBuffer.kind === "queued" || bufferMeta.scheduled) {
      if (!handle.isDirty()) {
        handle.discard();
        onCloseBuffer(closeTarget());
      } else {
        handle.flashDirtyHint();
      }
      return;
    }
    closingRef.current = true;
    const finish = (): void => {
      closingRef.current = false;
      onCloseBuffer(closeTarget());
    };
    if (handle.isDirty() && handle.isSendable()) {
      void handle.save({ silent: true }).then((ok) => {
        if (ok) finish();
        else closingRef.current = false;
      }).catch((e: Error) => {
        closingRef.current = false;
        notify(e.message, "error");
      });
    } else if (!handle.isDirty()) {
      handle.discard();
      finish();
    } else {
      closingRef.current = false;
      handle.flashDirtyHint();
    }
  }, [activeBuffer.kind, bufferMeta.scheduled, closeTarget, closingRef, isNew, onCloseBuffer, pendingRef]);

  const handleDiscard = useCallback((): void => {
    pendingRef.current?.discard();
    onCloseBuffer(closeTarget());
  }, [closeTarget, onCloseBuffer, pendingRef]);

  const handleSaveAndClose = useCallback((): void => {
    const handle = pendingRef.current;
    if (!handle || closingRef.current) return;
    closingRef.current = true;
    void saveAndConfirmRow(sessionId, handle, resolvedRow).then((ok) => {
      if (ok) onCloseBuffer(closeTarget());
    }).catch((e: Error) => notify(e.message, "error")).finally(() => {
      closingRef.current = false;
    });
  }, [closeTarget, closingRef, onCloseBuffer, pendingRef, resolvedRow, sessionId]);

  return { handleEscape, handleDiscard, handleSaveAndClose };
}

export interface PinnedDeliverySource {
  readonly kind: DesktopPromptBuffer["kind"];
  readonly row: QueuedMessage | null;
}

export function useDesktopBufferActions(args: DesktopBufferActionsArgs) {
  const { activeBuffer, resolvedRow, status } = args;
  const closeTarget = useCallback((): { kind: "queued" | "draft"; id: string } | undefined => {
    if (
      (activeBuffer.kind === "queued" || activeBuffer.kind === "draft") &&
      activeBuffer.origin === "list" && resolvedRow
    ) {
      return { kind: activeBuffer.kind, id: resolvedRow.id };
    }
    return undefined;
  }, [activeBuffer, resolvedRow]);
  const closing = useBufferCloseActions(args, closeTarget);
  return {
    ...closing,
    handleSave: closing.handleSaveAndClose,
    toolbarPresentation: buildToolbarPresentation(args, status === "busy"),
  };
}
