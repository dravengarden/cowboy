import type { FocusLayerStore } from "../primitives/KeyScope";

export interface LayerTWatchOptions {
  document: EventTarget;
  window: EventTarget;
  layers: Pick<FocusLayerStore, "top" | "subscribe">;
  /** False when an explicitly controlled hint has no hovered anchor. */
  trackPointer: boolean;
  insideAnchor: (target: EventTarget | null) => boolean;
  insideCard: (target: EventTarget | null) => boolean;
  interactive: boolean;
  leaveDelay: number;
  onDismiss: (event: Event) => void;
}

/**
 * One transient observer per pending/visible hint, never one per resting row.
 * Read the same registry used by desktopLayerFocusStore, but never reserve or
 * push a layer. Opening another plane invalidates the hover intent; patches
 * to the current plane (e.g. an updated title or hints) do not.
 */
export function watchLayerT({
  document,
  window,
  layers,
  trackPointer,
  insideAnchor,
  insideCard,
  interactive,
  leaveDelay,
  onDismiss,
}: LayerTWatchOptions): () => void {
  let topId = layers.top()?.id;
  let leave: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const clearLeave = () => {
    clearTimeout(leave);
    leave = undefined;
  };
  const dismiss = (event: Event) => {
    if (stopped) return;
    stop();
    onDismiss(event);
  };
  const onWorkspaceGesture = (event: Event) => {
    // Opt-in read-only cards can be selected/scrolled with the pointer.
    // All workspace gestures, including pointerdown on the anchor, dismiss.
    if (interactive && insideCard(event.target)) return;
    dismiss(event);
  };
  const onPointerOver = (event: Event) => {
    if (insideAnchor(event.target) || (interactive && insideCard(event.target))) {
      clearLeave();
    } else if (leaveDelay > 0) {
      leave ??= setTimeout(() => dismiss(event), leaveDelay);
    } else {
      dismiss(event);
    }
  };
  const unsubscribe = layers.subscribe(() => {
    const nextId = layers.top()?.id;
    if (nextId !== topId) {
      topId = nextId;
      dismiss(new Event("tooltip-focus-plane-change"));
    }
  });

  document.addEventListener("keydown", dismiss, true);
  document.addEventListener("pointerdown", onWorkspaceGesture, true);
  document.addEventListener("scroll", onWorkspaceGesture, true);
  if (trackPointer) document.addEventListener("pointerover", onPointerOver, true);
  window.addEventListener("blur", dismiss);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearLeave();
    unsubscribe();
    document.removeEventListener("keydown", dismiss, true);
    document.removeEventListener("pointerdown", onWorkspaceGesture, true);
    document.removeEventListener("scroll", onWorkspaceGesture, true);
    if (trackPointer) document.removeEventListener("pointerover", onPointerOver, true);
    window.removeEventListener("blur", dismiss);
  }
  return stop;
}
