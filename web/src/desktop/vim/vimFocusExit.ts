import type { EditorView } from "@codemirror/view";
import { IME_COMPOSITION_END_HOLD_MS, imeOwnsEditable } from "../../imeKey";

/**
 * A native focusout isn't necessarily a Vim focus exit. macOS's candidate
 * window can leave BODY focused during composition, including a gap between
 * compositionend and the final input/DOM mutation. Sending Vim Escape in
 * that gap moves the caret left, strands the preedit and can cancel the
 * incoming commit as Normal-mode text.
 *
 * Track this per editor, not from the page-wide IME status or region paint.
 * An ambiguous BODY exit waits for an actual focus destination, even if the
 * ordinary commit hold expires. A confirmed destination settles after the
 * hold; no timer ever refocuses the editor or writes native Selection.
 */
export class VimFocusExit {
  private endedAt = 0;
  private pending = false;
  private timer: number | null = null;
  private destroyed = false;

  constructor(
    private readonly view: EditorView,
    private readonly composing: () => boolean,
    private readonly onExit: (preserveMode: boolean) => void,
  ) {}

  get nativeInputHeld(): boolean {
    return imeOwnsEditable(this.composing(), this.endedAt, Date.now());
  }

  get awaitingNativeFocus(): boolean {
    return this.pending;
  }

  compositionStart(): void {
    this.endedAt = 0;
    this.cancelTimer();
  }

  compositionEnd(): void {
    this.endedAt = Date.now();
    if (this.pending) this.reconcileSoon(true);
  }

  focusOut(): void {
    // Record ownership at the event boundary, before a compositionend or
    // delayed microtask can hide why the host lost focus.
    if (this.nativeInputHeld) this.trackDestination();
    this.reconcileSoon();
  }

  abort(): void {
    this.endedAt = 0;
    this.clearPending();
  }

  destroy(): void {
    this.destroyed = true;
    this.abort();
  }

  private readonly onFocusIn = (): void => this.reconcileSoon(true);

  private trackDestination(): void {
    if (this.pending) return;
    this.pending = true;
    this.view.dom.ownerDocument.addEventListener("focusin", this.onFocusIn, true);
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    globalThis.clearTimeout(this.timer);
    this.timer = null;
  }

  private clearPending(): void {
    if (this.pending) {
      this.pending = false;
      this.view.dom.ownerDocument.removeEventListener("focusin", this.onFocusIn, true);
    }
    this.cancelTimer();
  }

  private reconcileSoon(pendingOnly = false): void {
    queueMicrotask(() => {
      if (!pendingOnly || this.pending) this.reconcile();
    });
  }

  private reconcile(): void {
    if (this.destroyed || !this.view.dom.isConnected) return;
    const active = this.view.root.activeElement;
    if (this.view.dom.contains(active)) {
      this.clearPending();
      return;
    }
    const unknownDestination = active === null || active === this.view.dom.ownerDocument.body;
    if (this.nativeInputHeld) {
      this.trackDestination();
      if (!unknownDestination && !this.composing() && this.timer === null) {
        this.timer = globalThis.setTimeout(
          () => {
            this.timer = null;
            this.reconcile();
          },
          Math.max(0, this.endedAt + IME_COMPOSITION_END_HOLD_MS - Date.now()),
        );
      }
      return;
    }
    if (this.pending && unknownDestination) return;
    this.clearPending();
    // Workspace-prefix navigation preserves the editor's mode; an actual
    // outside focus destination keeps the existing normalization policy.
    this.onExit(active instanceof Element && active.closest("[data-desktop-region]") !== null);
  }
}
