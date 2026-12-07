import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { ComposerDraftController } from "../../composer/useComposerDraftController";
import type { ComposerEditorHandle } from "../../ComposerEditor";
import { getDraft, setDraft } from "../../draftStore";
import { imageTokensInText } from "../../attachments";
import { prepareUserPrompt } from "../../composer/slashCommandIntent";
import type { DeliveryTarget } from "../../currentTurnDelivery";
import { cachedDeliveryOptions, readDeliveryOptionsRetrying } from "../../deliveryPolicy";
import type { Delivery } from "../../protocol";
import {
  addDraft,
  currentTurnPrompt,
  frontPrompt,
  notify,
  pauseQueueConfirmed,
  currentSessions,
  scheduleDraft,
  submitPrompt,
  wrapUpPrompt,
} from "../../store";
import { newDraftBufferCmid, recordLastSubmittedPending } from "../promptBuffer";
import type { EditorBinding, PromptSendCapture } from "../stage/promptTargetStore";
import {
  captureDesktopPrompt,
  finishDesktopPrompt,
  type PromptTargetStore,
  waitForPromptComposition,
  trackSentPrefix,
  settleMountedDesktopPrompt,
} from "./promptSendCapture";
import { desktopCompositionActive } from "../commands/keyIntent";

export type NewPromptDelivery =
  | "send"
  | "front"
  | "steer"
  | "tool_boundary"
  | "wrap_up"
  | "send_and_pause"
  | "draft"
  | "schedule";
export interface PromptDeliveryRequest {
  mode: NewPromptDelivery;
  target?: DeliveryTarget | undefined;
  schedule?: { fireAtMs: number; delivery: Delivery } | undefined;
}

async function sendCaptured(
  capture: PromptSendCapture,
  text: string,
  request: PromptDeliveryRequest,
  lastTarget: DeliveryTarget | undefined,
): Promise<void> {
  const { sessionId, cmid, attachments } = capture;
  const atts = [...attachments];
  switch (request.mode) {
    case "draft":
      await addDraft(sessionId, capture.text.trimEnd(), atts, cmid);
      recordLastSubmittedPending(sessionId, { kind: "draft", cmid, at: Date.now() });
      return;
    case "schedule":
      if (!request.schedule) throw new Error("Choose a send time.");
      await scheduleDraft(sessionId, { text, attachments: atts, ...request.schedule });
      return;
    case "front":
      await frontPrompt(sessionId, text, atts);
      return;
    case "steer":
    case "tool_boundary":
    case "wrap_up": {
      // Read the live admission policy for the captured session. Never replace
      // a target known at activation with a newer worker/turn after an await.
      const options = await readDeliveryOptionsRetrying(sessionId);
      const target = request.target ?? lastTarget ?? options.target;
      if (
        !target ||
        target.turn_id !== options.target?.turn_id ||
        target.worker_epoch !== options.target.worker_epoch
      ) {
        throw new Error("The active turn changed. Send to the queue instead.");
      }
      if (request.mode === "wrap_up") {
        if (!options.wrap_up_steering || options.paused || options.editing) {
          throw new Error("Wrap up is no longer available.");
        }
        await wrapUpPrompt(sessionId, text, atts, target);
      } else {
        if (
          !options.steer ||
          (request.mode === "tool_boundary" && !options.controls.next_checkpoint)
        ) {
          throw new Error("The active turn cannot accept this delivery.");
        }
        await currentTurnPrompt(sessionId, text, atts, target, request.mode === "tool_boundary");
      }
      return;
    }
    case "send_and_pause":
      await pauseQueueConfirmed(sessionId);
      break;
    default:
      break;
  }
  await submitPrompt(sessionId, text, atts, cmid);
  recordLastSubmittedPending(sessionId, { kind: "queued", cmid, at: Date.now() });
}

// One commit per session even across a remount/tab switch. Retrying a durable
// mutation is the queue controller's responsibility, not a second editor send.
const committing = new Set<string>();

export function usePromptSendController(
  sessionId: string,
  editorRef: RefObject<ComposerEditorHandle | null>,
  draft: ComposerDraftController,
  store: PromptTargetStore,
  binding: EditorBinding | null,
) {
  const mounted = useRef(false);
  const latest = useRef(draft);
  const cancelSettlement = useRef<(() => void) | null>(null);
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    latest.current = draft;
  }, [draft]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelSettlement.current?.();
    };
  }, []);
  const send = (request: PromptDeliveryRequest): boolean => {
    const live = latest.current;
    const editor = editorRef.current;
    if (
      !mounted.current ||
      !editor ||
      committing.has(sessionId) ||
      !live.sendable ||
      desktopCompositionActive() ||
      editor.isComposing?.()
    )
      return false;
    const session = currentSessions().find((entry) => entry.id === sessionId);
    if (!session || session.system) return false;
    const repositoryRevision = getDraft(sessionId);
    const text = editor.getValue();
    const atts = live.readAttachments();
    // Restored image tokens are not sendable until all their bytes arrive.
    if (
      imageTokensInText(text).some(
        (token) => !atts.some((att) => att.id === token.id && !att.pending),
      )
    ) {
      notify("Wait for attachments to finish restoring.", "info");
      return false;
    }
    const capture = captureDesktopPrompt(
      store,
      binding,
      {
        text,
        attachments: atts,
        caret: editor.getSelection() ?? { anchor: text.length, head: text.length },
        composing: false,
      },
      request.mode === "draft" || request.mode === "schedule" || request.mode === "wrap_up"
        ? "send"
        : request.mode,
      newDraftBufferCmid(),
    );
    if (!capture) return false;
    const lastTarget = request.target ?? cachedDeliveryOptions(sessionId)?.target ?? undefined;
    const prepared =
      request.mode === "draft"
        ? capture.text
        : prepareUserPrompt(capture.text.trimEnd(), editor.consumeSelectedSlashCommand());
    committing.add(sessionId);
    setPending(true);
    const identity = editor.editorIdentity?.() ?? editor;
    const prefix = trackSentPrefix(capture.text);
    const unwatch = live.watchText(prefix.observe);
    const sameBinding = () =>
      store.get().bindingRevision === binding?.bindingRevision &&
      store.get().target?.sessionId === sessionId;
    const sameEditor = () => {
      const current = editorRef.current;
      return mounted.current && sameBinding() && current != null &&
        (current.editorIdentity?.() ?? current) === identity;
    };
    void sendCaptured(capture, prepared, request, lastTarget)
      .then(async () => {
        if (!mounted.current) {
          finishDesktopPrompt(store, capture,
            () => prefix.intact() && !prefix.edited() && getDraft(sessionId) === repositoryRevision,
            () => setDraft(sessionId, { text: "", attachments: [] }));
          return;
        }
        if (!sameEditor() || !prefix.intact()) return;
        const wait = waitForPromptComposition(
          () => desktopCompositionActive() || Boolean(editorRef.current?.isComposing?.()),
          sameEditor,
        );
        cancelSettlement.current = wait.cancel;
        if (!(await wait.ready) || !sameEditor() || !prefix.intact() || !binding) return;
        const current = editorRef.current!;
        settleMountedDesktopPrompt(
          store, binding, capture, prefix, atts,
          () => ({
            text: current.getValue(),
            attachments: latest.current.readAttachments(),
            caret: current.getSelection(),
            composing: desktopCompositionActive() || Boolean(current.isComposing?.()),
          }),
          () => getDraft(sessionId) === repositoryRevision,
          () => latest.current.clear(),
          (length) => latest.current.consumeSentPrefix(length, atts),
        );
      })
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : "Delivery failed.", "error");
      })
      .finally(() => {
        unwatch();
        cancelSettlement.current = null;
        committing.delete(sessionId);
        if (mounted.current) setPending(false);
      });
    return true;
  };
  return { send, pending };
}
