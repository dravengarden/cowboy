import type { Attachment } from "../../attachments";
import {
  capturePromptSend,
  createPromptTargetState,
  finishCapturedSend,
  promptDraft,
  type EditorBinding,
  type PromptDeliveryMode,
  type PromptSendCapture,
  type PromptTargetState,
  setWritableTargets,
  swapPromptTarget,
  writePromptDraft,
} from "../stage/promptTargetStore";
import type { StageStore } from "../stage/deviceLocalStore";

export type PromptTargetStore = StageStore<PromptTargetState>;

export function singlePromptTarget(sessionId: string): PromptTargetState {
  const target = { sessionId, paneId: 1 as const };
  return swapPromptTarget(setWritableTargets(createPromptTargetState(), [target]), target).state;
}

export interface LivePromptReading {
  text: string;
  attachments: readonly Attachment[];
  caret: { anchor: number; head: number };
  composing: boolean;
}

/** Snapshot the live uncontrolled CM6 document, not its mount value or the
 * render that happened to create the button. The stage's target is explicit
 * and may not be writable. This is the last synchronous step before delivery. */
export function captureDesktopPrompt(
  store: PromptTargetStore,
  binding: EditorBinding | null,
  reading: LivePromptReading,
  mode: PromptDeliveryMode,
  cmid: string,
): PromptSendCapture | null {
  if (!binding) return null;
  const sessionId = binding.sessionId;
  const revision = promptDraft(store.get(), sessionId).draftRevision;
  const written = store.update((state) => writePromptDraft(state, binding, revision, reading));
  return capturePromptSend(
    written,
    binding,
    promptDraft(written, sessionId).draftRevision,
    mode,
    cmid,
  );
}

/** The draft repository remains the content owner. An accepted old send is
 * allowed to clear only the exact repository revision that was captured,
 * including attachment bytes and edits that subsequently reverted to the same
 * text. A stale CM6 callback must not write to the newly bound editor. */
export function finishDesktopPrompt(
  store: PromptTargetStore,
  capture: PromptSendCapture,
  ownsRevision: () => boolean,
  clear: () => void,
): boolean {
  if (!ownsRevision()) return false;
  const before = store.get();
  const after = finishCapturedSend(before, capture);
  if (before === after) return false;
  store.update((current) => finishCapturedSend(current, capture));
  clear();
  return true;
}
