import { type RefObject, useEffect, useMemo, useRef } from "react";
import type { ComposerEditorHandle, ComposerEditorSelection } from "../../ComposerEditor";
import type { QueuedMessage } from "../../store/types";
import { useQueueEditHoldStatus } from "../../queueEditingHold";
import { getVimMode } from "../../vimModeStore";
import type { DesktopPendingBufferHandle } from "../DesktopPendingBufferEditor";
import { createPromptChordTracker } from "../DesktopPromptVimShortcuts";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { requestDesktopEditorInsert } from "../editorInsert";
import { newDraftBufferCmid } from "../promptBuffer";
import type { DesktopPromptWorkbenchProps } from "../DesktopPromptWorkbench";
import { usePromptBufferActions } from "./usePromptBufferActions";
import {
  useWorkbenchBufferState,
  useWorkbenchCanvasKeys,
  useWorkbenchEvents,
  useWorkbenchStatusSync,
} from "./useWorkbenchBufferState";
import { usePromptCompanion } from "./usePromptCompanion";
import { requestPromptStop } from "./usePromptSessionActions";
import { usePromptImageActions } from "./usePromptImageActions";

function useDeliveryRestore(
  bufferKey: string,
  activeEditorProxy: RefObject<ComposerEditorHandle | null>,
  actions: ReturnType<typeof usePromptBufferActions>,
) {
  const bufferKeyRef = useRef(bufferKey);
  bufferKeyRef.current = bufferKey;
  const deliveryRestoreRef = useRef<{
    bufferKey: string;
    vimMode: string;
    selection: ComposerEditorSelection | undefined;
  } | null>(null);
  const prevDeliveryAnchorRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (actions.deliveryAnchor && !prevDeliveryAnchorRef.current) {
      deliveryRestoreRef.current = {
        bufferKey: bufferKeyRef.current,
        vimMode: getVimMode(),
        selection: activeEditorProxy.current?.getSelection(),
      };
    }
    prevDeliveryAnchorRef.current = actions.deliveryAnchor;
  }, [actions.deliveryAnchor, activeEditorProxy]);

  const closeDelivery = (): void => {
    const snap = deliveryRestoreRef.current;
    deliveryRestoreRef.current = null;
    actions.closeDelivery();
    requestAnimationFrame(() => {
      if (!snap || bufferKeyRef.current !== snap.bufferKey) return;
      const editor = activeEditorProxy.current;
      if (snap.selection) editor?.focusSelection(snap.selection);
      else editor?.focus();
      if (snap.vimMode === "insert") requestDesktopEditorInsert();
    });
  };
  return closeDelivery;
}

export function useDesktopWorkbenchController({
  sessionId,
  queue,
  drafts,
  status,
  paused,
  serverConnected,
  planSlot,
  newPromptEditorRef,
  sendButtonRef,
  newPrompt,
  onScheduleDraft,
  onMoveDraft,
}: DesktopPromptWorkbenchProps) {
  const workspace = useDesktopWorkspace();
  const holdStatus = useQueueEditHoldStatus(sessionId);
  const companion = usePromptCompanion(workspace, !!planSlot);
  const pendingRef = useRef<DesktopPendingBufferHandle | null>(null);
  const closingRef = useRef(false);
  const chordTrackerRef = useRef(createPromptChordTracker());
  const composerPaperRef = useRef<HTMLDivElement | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  const state = useWorkbenchBufferState({
    sessionId,
    queue,
    drafts,
    pendingRef,
    workspace,
    closingRef,
    rootRef: workbenchRef,
  });

  useWorkbenchEvents({
    sessionId,
    queue,
    drafts,
    activeBuffer: state.activeBuffer,
    composerPaperRef,
    chordTrackerRef,
    setActiveBuffer: state.setActiveBuffer,
    openBuffer: state.openBuffer,
    workspace,
  });

  const actions = usePromptBufferActions({
    sessionId,
    status,
    paused,
    serverConnected,
    queue,
    activeBuffer: state.activeBuffer,
    resolvedRow: state.resolved?.row ?? null,
    pendingRef,
    sendButtonRef,
    bufferMeta: state.bufferMeta,
    newPrompt,
    onScheduleDraft,
    onMoveDraft,
    onCloseBuffer: state.closeBuffer,
    onOpenStop: () => requestPromptStop(sessionId),
    closingRef,
  });

  useWorkbenchStatusSync({
    activeBuffer: state.activeBuffer,
    resolved: state.resolved,
    bufferMeta: state.bufferMeta,
    holdStatus,
    toolbarPresentation: actions.toolbarPresentation,
  });

  const activeEditorProxy = useMemo<RefObject<ComposerEditorHandle | null>>(
    () => ({
      get current(): ComposerEditorHandle | null {
        return state.activeBuffer.kind === "new"
          ? newPromptEditorRef.current
          : (pendingRef.current?.editor() ?? null);
      },
    }),
    [newPromptEditorRef, state.activeBuffer.kind],
  );

  const images = usePromptImageActions(activeEditorProxy);

  const onCanvasKeyDownCapture = useWorkbenchCanvasKeys({
    sessionId,
    queue,
    drafts,
    activeBuffer: state.activeBuffer,
    newPrompt,
    chordTrackerRef,
    openBuffer: state.openBuffer,
    onSaveAndClose: actions.handleSaveAndClose,
    onDiscard: actions.handleDiscard,
  });

  const bufferKey =
    state.activeBuffer.kind === "new"
      ? "new"
      : state.activeBuffer.kind === "new-draft"
        ? `draft:${state.activeBuffer.cmid}`
        : `${state.activeBuffer.kind}:${state.activeBuffer.cmid ?? state.activeBuffer.id}`;
  const closeDelivery = useDeliveryRestore(bufferKey, activeEditorProxy, actions);
  const onEditRow = (
    kind: "queued" | "draft",
    msg: QueuedMessage,
    entryMode: "normal" | "insert",
  ): void => {
    state.openBuffer({
      kind,
      id: msg.id,
      ...(msg.cmid ? { cmid: msg.cmid } : {}),
      origin: "list",
      entryMode,
    });
  };
  const onNewDraft = (): void => {
    state.openBuffer({
      kind: "new-draft",
      cmid: newDraftBufferCmid(),
      origin: "list",
      entryMode: "insert",
    });
  };
  return {
    workspace,
    companion,
    pendingRef,
    composerPaperRef,
    workbenchRef,
    state,
    actions,
    activeEditorProxy,
    images,
    onCanvasKeyDownCapture,
    bufferKey,
    onEditRow,
    onNewDraft,
    closeDelivery,
  };
}
