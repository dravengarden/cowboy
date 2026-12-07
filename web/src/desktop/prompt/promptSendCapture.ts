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

/** Wait outside the native editing transaction, including CM6's short
 * post-composition hold. Cancel on replacement/unmount, never force a commit. */
export function waitForPromptComposition(
  composing: () => boolean,
  ownsEditor: () => boolean,
): { ready: Promise<boolean>; cancel: () => void } {
  let cancel = () => {};
  const ready = new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (allowed: boolean) => {
      clearTimeout(timer);
      globalThis.document?.removeEventListener("compositionend", schedule, true);
      resolve(allowed);
    };
    const check = () => {
      if (!ownsEditor()) finish(false);
      else if (!composing()) finish(true);
      else schedule();
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(check, 60);
    };
    cancel = () => finish(false);
    globalThis.document?.addEventListener("compositionend", schedule, true);
    check();
  });
  return { ready, cancel };
}

/** A prefix edit is irreversible for this send, even when the user undoes it. */
export function trackSentPrefix(text: string) {
  let intact = true;
  let edited = false;
  return {
    observe(next: string) {
      if (next !== text) edited = true;
      if (!next.startsWith(text)) intact = false;
    },
    intact: () => intact,
    edited: () => edited,
    removalLength(next: string): number | null {
      if (!intact || !next.startsWith(text) || next.length <= text.length) return null;
      return text.length + (next.slice(text.length).match(/^\n+/)?.[0].length ?? 0);
    },
  };
}

/** The live editor and its owner have already survived the durability and
 * composition barriers. Reconcile the stage snapshot with that editor, not
 * with the stale render that originally initiated the send. */
export function settleMountedDesktopPrompt(
  store: PromptTargetStore,
  binding: EditorBinding,
  capture: PromptSendCapture,
  prefix: ReturnType<typeof trackSentPrefix>,
  sentAttachments: readonly Attachment[],
  read: () => LivePromptReading,
  ownsRevision: () => boolean,
  clear: () => void,
  consume: (length: number) => boolean,
): boolean {
  const state = store.get();
  if (state.bindingRevision !== binding.bindingRevision ||
      state.target?.sessionId !== binding.sessionId || !prefix.intact()) return false;
  const current = read();
  if (current.composing || !current.text.startsWith(capture.text)) return false;
  const unchanged = current.text === capture.text &&
    current.attachments.length === sentAttachments.length &&
    current.attachments.every((attachment, index) => attachment === sentAttachments[index]);
  const snapshot = () => store.update((state) => writePromptDraft(
    state, binding, promptDraft(state, binding.sessionId).draftRevision, read(),
  ));
  if (unchanged) {
    if (prefix.edited() || !ownsRevision()) return false;
    // A composition hold may still be recorded in the stage even though
    // the live editor has settled. Refresh only that exceptional snapshot.
    if (promptDraft(state, binding.sessionId).composing) snapshot();
    return finishDesktopPrompt(store, capture, () => true, clear);
  }
  const length = prefix.removalLength(current.text);
  if (length === null || !consume(length)) return false;
  snapshot();
  return true;
}
