import { useEffect, useMemo, useState } from "react";
import {
  ANNOTATIONS_CHANGED,
  annotationKey,
  boundedTranslatedQuote,
  migrateAnnotationsToDocId,
  readDocumentNotes,
  reanchorNotes,
  writeAnnotations,
  type ReadingMode,
  type ReviewNote,
} from "./annotations";
import type { DocumentBlock } from "./blockSegmenter";

export function useAnnotations(
  sessionId: string,
  path: string,
  blocks: readonly DocumentBlock[],
  docId?: string,
) {
  const key = annotationKey(sessionId, path, docId);
  const [state, setState] = useState(() => ({
    key,
    notes: readDocumentNotes(sessionId, path, docId),
  }));
  const notes = state.key === key ? state.notes : readDocumentNotes(sessionId, path, docId);
  useEffect(() => {
    function sync(event?: Event) {
      if (event instanceof CustomEvent && event.detail !== key) return;
      if (event instanceof StorageEvent && event.key !== null && event.key !== key) return;
      setState({ key, notes: readDocumentNotes(sessionId, path, docId) });
    }
    // Materialize prior revision-keyed notes so the artifact-wide bar can
    // also discover them. Persist even before the first new comment.
    try {
      if (localStorage.getItem(key) === null) {
        if (docId) migrateAnnotationsToDocId(sessionId, path, docId);
        else {
          const legacy = readDocumentNotes(sessionId, path);
          if (legacy.length) writeAnnotations(key, legacy);
        }
      }
    } catch {
      /* Storage unavailable. */
    }
    sync();
    window.addEventListener(ANNOTATIONS_CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ANNOTATIONS_CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, [key, sessionId, path, docId]);

  function update(transform: (current: ReviewNote[]) => ReviewNote[]) {
    let current = notes;
    try {
      if (localStorage.getItem(key) !== null) current = readDocumentNotes(sessionId, path, docId);
    } catch {
      /* Fall back to the in-memory notes. */
    }
    const next = transform(current);
    writeAnnotations(key, next);
    setState({ key, notes: next });
  }
  const anchored = useMemo(() => reanchorNotes(notes, blocks), [notes, blocks]);
  return {
    notes: anchored,
    add: (
      block: DocumentBlock,
      revision: string,
      comment: string,
      readingMode: ReadingMode,
      translatedQuote?: string,
    ) => {
      update((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          revision,
          section: block.section,
          quote: block.enMarkdown,
          blockHash: block.blockHash,
          occurrence: block.occurrence,
          lineRange: [block.lineStart, block.lineEnd],
          readingMode,
          ...(translatedQuote ? { translatedQuote: boundedTranslatedQuote(translatedQuote) } : {}),
          comment,
          resolved: false,
        },
      ]);
    },
    resolve: (id: string) =>
      update((current) => current.map((n) => (n.id === id ? { ...n, resolved: !n.resolved } : n))),
    remove: (id: string) => update((current) => current.filter((n) => n.id !== id)),
  };
}
