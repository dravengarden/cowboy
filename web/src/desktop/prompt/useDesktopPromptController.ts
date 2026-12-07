import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComposerEditorHandle } from "../../ComposerEditor";
import {
  useComposerQueue,
  useComposerDraftController,
} from "../../composer/useComposerDraftController";
import { useComposerStoreSlices } from "../../composer/useComposerStoreSlices";
import { useComposerFileDrop } from "../../composer/composerFileDrop";
import { attachmentTrayForSurface } from "../../composer/attachmentPresentation";
import { getDraft } from "../../draftStore";
import { mergeCowboySkillCommands } from "../../integration/cowboySkillExpansion";
import { prefetchDeliveryOptions } from "../../deliveryPolicy";
import { isCurrentContextReady, pendingAgentSwitch } from "../../sessionContext";
import { useAnnouncedSessionContext } from "../../SessionContextCue";
import {
  COMPOSER_FOCUS_EVENT,
  requestNewFrom,
  sessionSettingsEventMatches,
} from "../../sessionSettingsOpen";
import { notify, scheduleDraft, unscheduleDraft, readPresentedDrafts } from "../../store";
import { useVimSetting } from "../../vimSetting";
import type { Delivery, DraftSchedule, Status } from "../../protocol";
import type { PromptTargetStore } from "./promptSendCapture";
import { usePromptSendController } from "./usePromptSendController";
import type { V4NewPromptCallbacks } from "./usePromptBufferActions";
import { usePromptBinding } from "./usePromptBinding";
import { requestPromptStop } from "./usePromptSessionActions";

const EMPTY_TRAY: ReturnType<typeof attachmentTrayForSurface> = [];

interface ScheduleSelection {
  sessionId: string;
  id?: string | undefined;
  cmid?: string | undefined;
  initial: DraftSchedule | null;
  source: ReturnType<typeof getDraft> | null;
}
function usePromptSchedule(
  sessionId: string,
  send: ReturnType<typeof usePromptSendController>["send"],
) {
  const [selection, setSelection] = useState<ScheduleSelection | null>(null);
  const open = (id?: string): void => {
    const row = id ? readPresentedDrafts(sessionId).find((draft) => draft.id === id) : undefined;
    if (id && !row) {
      notify(
        "This draft is still being saved. Try scheduling it again when it appears in Drafts.",
        "info",
      );
      return;
    }
    setSelection({
      sessionId,
      id,
      cmid: row?.cmid,
      initial: row?.schedule ?? null,
      source: id ? null : getDraft(sessionId),
    });
  };
  const close = (): void => setSelection(null);
  const commit = (fireAtMs: number, delivery: Delivery): void => {
    const captured = selection;
    if (!captured || captured.sessionId !== sessionId || fireAtMs <= Date.now()) return;
    if (captured.id) {
      const row = readPresentedDrafts(sessionId).find(
        (draft) => draft.id === captured.id && draft.cmid === captured.cmid,
      );
      if (!row) {
        notify("This draft changed. Review Drafts before scheduling.");
        close();
        return;
      }
      void scheduleDraft(sessionId, { id: row.id, fireAtMs, delivery }).catch((error: Error) =>
        notify(error.message),
      );
    } else {
      if (getDraft(sessionId) !== captured.source) {
        notify("The prompt changed. Review it before scheduling.", "info");
        close();
        return;
      }
      if (!send({ mode: "schedule", schedule: { fireAtMs, delivery } })) return;
    }
    close();
  };
  const unschedule = (): void => {
    const captured = selection;
    if (!captured?.id || captured.sessionId !== sessionId) return;
    void unscheduleDraft(sessionId, captured.id).catch((error: Error) => notify(error.message));
    close();
  };
  return { selection, open, close, commit, unschedule };
}

function usePromptFocusRequest(
  sessionId: string,
  editorRef: React.RefObject<ComposerEditorHandle | null>,
) {
  useEffect(() => {
    const focus = (event: Event): void => {
      if (!sessionSettingsEventMatches(event, sessionId)) return;
      requestAnimationFrame(() => editorRef.current?.focusEnd());
    };
    document.addEventListener(COMPOSER_FOCUS_EVENT, focus);
    return () => document.removeEventListener(COMPOSER_FOCUS_EVENT, focus);
  }, [editorRef, sessionId]);
}

export function useDesktopPromptController(
  sessionId: string,
  status: Status,
  targetStore?: PromptTargetStore,
) {
  const editorRef = useRef<ComposerEditorHandle>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selection = useComposerStoreSlices(sessionId, false);
  const draft = useComposerDraftController(sessionId, editorRef, { mirrorTextInReact: false });
  const queue = useComposerQueue(sessionId);
  const binding = usePromptBinding(sessionId, editorRef, draft.attachments, targetStore);
  const send = usePromptSendController(sessionId, editorRef, draft, binding.store, binding.binding);
  const schedule = usePromptSchedule(sessionId, send.send);
  const context = useAnnouncedSessionContext(sessionId);
  const nextAgentContext = pendingAgentSwitch(context);
  const contextReady = isCurrentContextReady(context);
  const [moveSrcId, setMoveSrcId] = useState<string | null>(null);
  const vim = useVimSetting();
  usePromptFocusRequest(sessionId, editorRef);
  const fileDrop = useComposerFileDrop(true, (files) =>
    draft.addFiles(files, { preserveFocus: true }),
  );
  const { serverConnected, sessionState, supportsCurrentTurn, timelineState } = selection;
  const busy = status === "busy";
  const currentTurnAvailable = serverConnected && busy && supportsCurrentTurn && contextReady;
  const wrapUpAvailable =
    serverConnected &&
    busy &&
    !supportsCurrentTurn &&
    sessionState.wrapUpSteering &&
    !sessionState.paused &&
    contextReady;
  useEffect(() => {
    if (currentTurnAvailable || wrapUpAvailable) prefetchDeliveryOptions(sessionId);
  }, [currentTurnAvailable, wrapUpAvailable, sessionId]);
  const commands = useMemo(
    () => mergeCowboySkillCommands(timelineState.availableCommands),
    [timelineState.availableCommands],
  );
  const commandReader = useCallback(() => commands, [commands]);
  const preparing = status === "starting";
  const dead = status === "exited" || status === "crashed" || status === "interrupted";
  const newPrompt: V4NewPromptCallbacks = {
    sendable: draft.sendable && binding.binding !== null,
    canInsert: !dead && binding.binding !== null,
    canJumpFront: queue.length > 0,
    canForce: !preparing && (busy || sessionState.paused || queue.length > 0),
    canCurrentTurn: currentTurnAvailable,
    pending: send.pending,
    progress: send.pending,
    sendLabel:
      busy || queue.length > 0 || sessionState.paused || preparing || !serverConnected
        ? "Queue"
        : nextAgentContext
          ? "Send & switch"
          : "Send",
    sendDescription: nextAgentContext
      ? "Send message and switch to the selected agent"
      : !serverConnected
        ? "Queue until Cowboy is reachable"
        : busy || queue.length > 0
          ? "Queue message for the next turn"
          : sessionState.paused
            ? "Queue until resumed"
            : dead
              ? "Send to resume session"
              : "Send message",
    unavailableReason: draft.attachments.some((attachment) => attachment.pending)
      ? "Wait for attachments to finish preparing"
      : "Write a message or attach a file first",
    onAttach: () => fileInputRef.current?.click(),
    onSaveDraft: () => {
      send.send({ mode: "draft" });
    },
    onSchedule: () => schedule.open(),
    onJumpFront: () => {
      send.send({ mode: "front" });
    },
    onForce: () => undefined, // Workbench owns the delivery picker.
    onCurrentTurn: () => {
      send.send({ mode: "steer" });
    },
    onSubmit: () => {
      send.send({ mode: "send" });
    },
    onDeliver: send.send,
    getDraftVersion: () => getDraft(sessionId),
    onCompositionStart: binding.onCompositionStart,
    onCompositionEnd: binding.onCompositionEnd,
    onFork: () => requestNewFrom(sessionId),
    getText: () => editorRef.current?.getValue() ?? draft.text,
  };
  return {
    selection,
    draft,
    queue,
    editorRef,
    sendButtonRef,
    fileInputRef,
    vim,
    fileDrop,
    binding,
    nextAgentContext,
    contextReady,
    currentTurnAvailable,
    wrapUpAvailable,
    commands: commandReader,
    newPrompt,
    schedule,
    moveSrcId,
    setMoveSrcId,
    trayAttachments: draft.attachments.length === 0 ? EMPTY_TRAY : attachmentTrayForSurface(draft.attachments, draft.text),
    offeredPrompt:
      !busy && !preparing && draft.attachments.length === 0 ? selection.predictedPrompt : null,
    placeholder: preparing
      ? "You can start typing while this session prepares…"
      : nextAgentContext
        ? "Message the new agent…"
        : "Message the agent…",
    onStop: () => requestPromptStop(sessionId),
  };
}
