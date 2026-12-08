import type { FocusLayerStore } from "../primitives/KeyScope";
import { type TooltipGroup, type TooltipStorm, tooltipStorm } from "./tooltipStorm";
import type { TooltipDensity } from "./tooltipSurface";

export interface LayerTWatchOptions {
  document: EventTarget;
  window: EventTarget;
  layers: Pick<FocusLayerStore, "snapshot" | "subscribe">;
  storm: TooltipStorm;
}

/** Default to the cold list group inside dense rows and tabs, including
 * legacy compact hints whose callers haven't opted into a group yet. */
export function layerTGroup(
  density: TooltipDensity,
  group: TooltipGroup | undefined,
  anchor?: Element,
): TooltipGroup {
  if (group) return group;
  if (
    density === "card" ||
    anchor?.closest(
      "[role='tab'], [role='listitem'], [role='menuitem'], [role='treeitem'], [role='option'], [role='menu'], [role='listbox'], [role='tree'], [data-ui-row], [data-desktop-item], .MuiListItemButton-root",
    )
  ) {
    return "list";
  }
  return "toolbar";
}

/** A single capture-phase observer per viewport, including when no hint is
 * pending. Otherwise a scroll between two hints could not start cooldown.
 * Read the focus registry without registering Layer T as a focus plane. */
export function watchLayerT({ document, window, layers, storm }: LayerTWatchOptions): () => void {
  let layerIds = layers.snapshot().map(({ id }) => id);
  const unsubscribe = layers.subscribe(() => {
    const next = layers.snapshot().map(({ id }) => id);
    if (next.length !== layerIds.length || next.some((id, i) => layerIds[i] !== id)) {
      layerIds = next;
      storm.interact(new Event("tooltip-focus-plane-change"));
    }
  });
  const interact = (event: Event) => storm.interact(event);
  const onPointerOver = (event: Event) => {
    if ((event as PointerEvent).pointerType !== "touch") storm.pointerOver(event);
  };
  const onPointerOut = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType !== "touch" && pointer.relatedTarget === null)
      storm.pointerOver(event, null);
  };
  const onPointerMove = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType !== "touch") {
      storm.pointerOver(event);
      storm.move(pointer.clientX, pointer.clientY);
    }
  };
  const gestures = ["keydown", "pointerdown", "scroll", "wheel"];
  for (const gesture of gestures) {
    document.addEventListener(gesture, interact, { capture: true, passive: true });
  }
  document.addEventListener("pointerover", onPointerOver, true);
  document.addEventListener("pointerout", onPointerOut, true);
  document.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  window.addEventListener("blur", interact);
  window.addEventListener("scroll", interact, { passive: true });
  return () => {
    unsubscribe();
    for (const gesture of gestures) document.removeEventListener(gesture, interact, true);
    document.removeEventListener("pointerover", onPointerOver, true);
    document.removeEventListener("pointerout", onPointerOut, true);
    document.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("blur", interact);
    window.removeEventListener("scroll", interact);
  };
}

let users = 0;
let stopWatching: (() => void) | undefined;

export function acquireLayerT(options: Omit<LayerTWatchOptions, "storm">): () => void {
  if (++users === 1) stopWatching = watchLayerT({ ...options, storm: tooltipStorm });
  return () => {
    if (--users === 0) {
      stopWatching?.();
      stopWatching = undefined;
    }
  };
}
