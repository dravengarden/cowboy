import { useSyncExternalStore } from "react";
import type { TranscriptVimMode, TranscriptVimState } from "./transcriptVimMotions";

/** Only the active reader projects a mode into the workspace status line.
 * A delayed disposal from another slot must not clear the new owner. */
export interface TranscriptVimStatus {
  sessionId: string;
  mode: TranscriptVimMode;
  count: number;
  pending: TranscriptVimState["pending"];
  searching: boolean;
}

export function createTranscriptVimStatusStore() {
  let owner: object | null = null;
  let current: TranscriptVimStatus | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: TranscriptVimStatus | null) => {
    current = next;
    for (const listener of listeners) listener();
  };
  return {
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(nextOwner: object, status: TranscriptVimStatus) {
      if (
        owner === nextOwner &&
        current?.sessionId === status.sessionId &&
        current.mode === status.mode &&
        current.count === status.count &&
        current.pending === status.pending &&
        current.searching === status.searching
      )
        return;
      owner = nextOwner;
      publish(status);
    },
    clear(previousOwner: object) {
      if (owner !== previousOwner) return;
      owner = null;
      publish(null);
    },
  };
}

export const transcriptVimStatus = createTranscriptVimStatusStore();
export const getTranscriptVimStatus = transcriptVimStatus.snapshot;

export function useTranscriptVimStatus(): TranscriptVimStatus | null {
  return useSyncExternalStore(
    transcriptVimStatus.subscribe,
    transcriptVimStatus.snapshot,
    () => null,
  );
}

export interface TranscriptCaretPaint {
  top: number;
  left: number;
  width: number;
  height: number;
  glyph: string;
  onSolid: boolean;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  fontStyle: string;
  letterSpacing: string;
  clipPath: string;
}

export interface TranscriptVimOverlayReading {
  mode: TranscriptVimMode;
  caret: TranscriptCaretPaint | null;
  search: string | null;
}

export interface TranscriptVimOverlaySource {
  snapshot(): TranscriptVimOverlayReading;
  subscribe(listener: () => void): () => void;
  commitSearch(query: string): boolean;
  cancelSearch(): void;
}

export function createTranscriptVimOverlayStore() {
  let current: TranscriptVimOverlayReading = { mode: "caret", caret: null, search: null };
  const listeners = new Set<() => void>();
  return {
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(next: TranscriptVimOverlayReading) {
      const before = current.caret;
      const after = next.caret;
      if (
        current.mode === next.mode &&
        current.search === next.search &&
        ((!before && !after) ||
          (before &&
            after &&
            (Object.keys(after) as (keyof TranscriptCaretPaint)[]).every(
              (key) => before[key] === after[key],
            )))
      )
        return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

export const TRANSCRIPT_VIM_MODE_LABEL: Record<TranscriptVimMode, string> = {
  caret: "CARET",
  visual: "VISUAL",
  "visual-line": "V-LINE",
};
