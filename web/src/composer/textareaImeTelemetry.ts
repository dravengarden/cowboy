import {
  recordUiAnomaly,
  recordUiEvent,
  sanitizeUiTraceId,
  setUiTelemetryBusy,
} from "../uiTelemetry.ts";
import {
  recordPlatformEditorSwap,
  reportRichTextPaste,
  type RichTextSurface,
} from "./richtextTelemetry.ts";

const IME_STUCK_MS = 15_000;

/**
 * Sample editor focus/caret after a host swap. Demotion (cm6 -> textarea)
 * mounts synchronously in `useLayoutEffect`, whereas promotion (textarea -> cm6)
 * creates the CM6 `EditorView` in a passive `useEffect` ~35-55ms later.
 * Sampling after CM6 mounts avoids false `caret_zero_after_swap` anomalies
 * while still catching real post-mount focus/caret loss and timing the handoff.
 */
export function schedulePlatformEditorSwapReport(params: {
  id: string;
  surface: RichTextSurface;
  promoted: boolean;
  text: string;
  imeHeld: boolean;
  hadFocus: boolean;
  pastePromotion: boolean;
  caretBefore: number | null;
  readEditor: () => { hasFocus: () => boolean; getSelection: () => { head: number } } | null;
}): () => void {
  const startedAt = performance.now();
  const emit = (delayMs?: number): void => {
    const ed = params.readEditor();
    recordPlatformEditorSwap({
      id: params.id,
      surface: params.surface,
      promoted: params.promoted,
      text: params.text,
      imeHeld: params.imeHeld,
      hadFocus: params.hadFocus,
      hasFocusAfter: ed?.hasFocus() ?? false,
      pastePromotion: params.pastePromotion,
      caretBefore: params.caretBefore,
      caretAfter: ed ? ed.getSelection().head : null,
      swapDelayMs: delayMs,
    });
  };
  if (!params.promoted) {
    emit(0);
    return () => undefined;
  }
  let cancelled = false;
  let attempts = 0;
  let rafId = 0;
  const poll = (): void => {
    if (cancelled) return;
    attempts += 1;
    const ed = params.readEditor();
    const focused = ed?.hasFocus() ?? false;
    const head = ed?.getSelection().head ?? 0;
    const elapsed = performance.now() - startedAt;
    if (focused || (head > 0 && !params.hadFocus) || attempts >= 6 || elapsed >= 120) {
      emit(elapsed);
      return;
    }
    rafId = globalThis.requestAnimationFrame(poll);
  };
  rafId = globalThis.requestAnimationFrame(poll);
  return () => {
    cancelled = true;
    if (rafId !== 0) globalThis.cancelAnimationFrame(rafId);
  };
}

class TextareaImeTracker {
  private session: {
    startMs: number;
    updates: number;
    docLenBefore: number;
    caretBefore: number;
  } | null = null;

  constructor(private traceId: string | undefined) {}

  setTrace(sessionId?: string): void {
    this.traceId = sanitizeUiTraceId("ed", sessionId);
  }

  onStart(el: HTMLTextAreaElement): void {
    if (this.session) return;
    setUiTelemetryBusy("ime", true);
    this.session = {
      startMs: performance.now(),
      updates: 0,
      docLenBefore: el.value.length,
      caretBefore: el.selectionStart ?? el.value.length,
    };
  }

  onUpdate(): void {
    if (this.session) this.session.updates += 1;
  }

  onEnd(el: HTMLTextAreaElement): void {
    const active = this.session;
    this.session = null;
    setUiTelemetryBusy("ime", false);
    if (!active) return;
    const durationMs = Math.max(0, performance.now() - active.startMs);
    const docLenAfter = el.value.length;
    const caretAfter = el.selectionStart ?? docLenAfter;
    const docLines = el.value.split("\n").length;
    const fields = {
      surface: "mobile" as const,
      editor: "textarea",
      source_mode: false,
      ended_by: "compositionend",
      duration_ms: Math.round(durationMs),
      update_count: active.updates,
      doc_len_before: active.docLenBefore,
      doc_len_after: docLenAfter,
      doc_delta: docLenAfter - active.docLenBefore,
      caret_before: active.caretBefore,
      caret_after: caretAfter,
      doc_lines: docLines,
    };
    const suspicious = durationMs > IME_STUCK_MS ||
      (docLenAfter > 0 && active.caretBefore > 0 && caretAfter === 0);
    if (suspicious) {
      recordUiAnomaly(
        "richtext",
        "richtext.anomaly.ime_session",
        "Native textarea IME session ended abnormally",
        fields,
        this.traceId,
      );
      return;
    }
    recordUiEvent(
      "richtext",
      "info",
      "richtext.ime.session",
      "Native textarea IME composition session completed",
      fields,
      this.traceId,
    );
  }

  onPaste(el: HTMLTextAreaElement, fileCount: number, textLen: number): void {
    reportRichTextPaste({
      traceId: this.traceId,
      surface: "mobile",
      kind: fileCount > 0 ? "images" : "text",
      insertedLen: textLen,
      fileCount,
      deferredByIme: this.session !== null,
      headBefore: el.selectionStart ?? el.value.length,
      headAfter: el.selectionEnd ?? el.value.length,
      docLenAfter: el.value.length,
    });
  }
}

const textareaImeTrackers = new WeakMap<HTMLTextAreaElement, TextareaImeTracker>();

/** Module-scoped WeakMap tracker so ComposerTextarea needs zero extra React hooks. */
export function textareaImeTelemetry(
  el: HTMLTextAreaElement,
  sessionId?: string,
): TextareaImeTracker {
  let tracker = textareaImeTrackers.get(el);
  if (!tracker) {
    tracker = new TextareaImeTracker(sanitizeUiTraceId("ed", sessionId));
    textareaImeTrackers.set(el, tracker);
  } else {
    tracker.setTrace(sessionId);
  }
  return tracker;
}
