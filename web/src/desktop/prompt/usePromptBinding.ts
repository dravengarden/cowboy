import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ComposerEditorHandle } from "../../ComposerEditor";
import type { Attachment } from "../../attachments";
import { createStageStore } from "../stage/deviceLocalStore";
import {
  boundPromptTarget,
  type EditorBinding,
  type PromptCaret,
  type PromptDraft,
  promptDraft,
  promptEditorBinding,
  writePromptDraft,
  sameAttachmentList,
} from "../stage/promptTargetStore";
import { type PromptTargetStore, singlePromptTarget } from "./promptSendCapture";
import { desktopCompositionActive } from "../commands/keyIntent";

/** The stage owns target/pin authority. The existing draft repository owns
 * durable content. The stage receives editor snapshots at binding boundaries,
 * not a second persistence mechanism or a React mirror per typed character. */
const rememberedCarets = new Map<string, PromptCaret>();
interface BoundSnapshot {
  binding: EditorBinding;
  draft: PromptDraft;
}
const readers = new WeakMap<PromptTargetStore, () => BoundSnapshot | undefined>();

/** Called by the stage in the same synchronous transaction as a target swap.
 * Reads the mounted CM6 document without subscribing the stage to keystrokes. */
export function readBoundPromptSnapshot(store: PromptTargetStore): BoundSnapshot | undefined {
  return readers.get(store)?.();
}

export function usePromptBinding(
  sessionId: string,
  editorRef: React.RefObject<ComposerEditorHandle | null>,
  attachments: readonly Attachment[],
  suppliedStore?: PromptTargetStore,
) {
  const fallback = useRef<PromptTargetStore | null>(null);
  if (!fallback.current) fallback.current = createStageStore(singlePromptTarget(sessionId));
  const store = suppliedStore ?? fallback.current;
  const bindingRevision = useSyncExternalStore(
    store.subscribe,
    () => store.get().bindingRevision * 2 + Number(boundPromptTarget(store.get()) !== null),
    () => store.get().bindingRevision * 2 + Number(boundPromptTarget(store.get()) !== null),
  );
  const binding = promptEditorBinding(store.get());
  const bound = binding?.sessionId === sessionId && boundPromptTarget(store.get()) ? binding : null;
  const previous = useRef<{ anchor: number; head: number; text: string } | null>(null);
  const initial = promptDraft(store.get(), sessionId);
  const restored = useRef(
    rememberedCarets.get(sessionId) ??
      (initial.draftRevision > 0 || initial.caret.head !== 0 || initial.caret.anchor !== 0
        ? initial.caret
        : null),
  );

  const read = (owner: EditorBinding | null, composing?: boolean): BoundSnapshot | undefined => {
    const editor = editorRef.current;
    if (!owner || !editor) return;
    const current = store.get();
    if (
      owner.bindingRevision !== current.bindingRevision ||
      owner.sessionId !== current.target?.sessionId
    )
      return;
    return {
      binding: owner,
      draft: {
        ...promptDraft(current, sessionId),
        text: editor.getValue(),
        caret: editor.getSelection(),
        attachments,
        composing: composing ?? (desktopCompositionActive() || Boolean(editor.isComposing?.())),
      },
    };
  };
  const snapshot = (owner: EditorBinding | null, composing?: boolean): void => {
    const readingSnapshot = read(owner, composing);
    if (!readingSnapshot) return;
    const { binding, draft: next } = readingSnapshot;
    const { text, caret, composing: isComposing } = next;
    const current = store.get();
    rememberedCarets.set(sessionId, caret);
    const reading = { text, ...caret };
    const draft = promptDraft(current, sessionId);
    if (
      previous.current?.text === reading.text &&
      previous.current.anchor === caret.anchor &&
      previous.current.head === caret.head &&
      draft.composing === isComposing &&
      draft.text === text &&
      draft.caret.anchor === caret.anchor &&
      draft.caret.head === caret.head &&
      sameAttachmentList(draft.attachments, attachments)
    )
      return;
    previous.current = reading;
    store.update((state) =>
      writePromptDraft(state, binding, draft.draftRevision, {
        text,
        attachments,
        caret,
        composing: isComposing,
      }),
    );
  };
  const latest = useRef({ owner: bound, snapshot, read });
  useLayoutEffect(() => {
    latest.current = { owner: bound, snapshot, read };
  });
  useLayoutEffect(() => {
    const reader = () => latest.current.read(latest.current.owner);
    readers.set(store, reader);
    return () => {
      latest.current.snapshot(latest.current.owner);
      if (readers.get(store) === reader) readers.delete(store);
    };
  }, [store]);
  // Use the existing ref-based editor and native composition events. No CM6
  // keymap, extension or contenteditable changes. Defer compositionend until
  // after CM6 has consumed the commit, and do not clear a newer composition.
  const onCompositionStart = () => snapshot(bound, true);
  const onCompositionEnd = () => {
    const owner = bound;
    requestAnimationFrame(() => {
      if (!desktopCompositionActive()) latest.current.snapshot(owner, false);
      else {
        // CM6's short candidate hold is not another native composition.
        setTimeout(() => {
          if (!desktopCompositionActive()) latest.current.snapshot(owner, false);
        }, 60);
      }
    });
  };
  const onBlur = () => snapshot(bound);
  const onSelection = () => {
    // The draft repository already sees CM6 changes. Do not clone attachment
    // bytes, notify the stage or write its target/pin storage on each keyup.
    const editor = editorRef.current;
    if (editor) rememberedCarets.set(sessionId, editor.getSelection());
  };
  const onPointerDown = () => {
    restored.current = null;
  };
  const onFocus = () => {
    const caret = restored.current;
    if (!caret) return;
    const editor = editorRef.current;
    if (!editor || editor.isComposing?.()) return;
    restored.current = null;
    requestAnimationFrame(() => {
      if (editorRef.current === editor && editor.hasFocus() && !editor.isComposing?.())
        editor.focusSelection(caret);
    });
  };
  return {
    store,
    binding: bound,
    bindingRevision,
    onFocus,
    onPointerDown,
    onCompositionStart,
    onCompositionEnd,
    onBlur,
    onSelection,
  };
}
