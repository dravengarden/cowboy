import type { FocusLayerStore } from "../KeyScope";
import { type TooltipGroup, type TooltipStorm, tooltipStorm } from "./tooltipStorm";
import type { TooltipDensity } from "./tooltipSurface";
import {
  contextDockFocusIn,
  contextDockFocusOut,
  enterContextDock,
  restoreContextDockFocus,
} from "./contextDockHosts";

export interface LayerTWatchOptions {
  document: EventTarget;
  window: EventTarget;
  layers: Pick<FocusLayerStore, "snapshot" | "subscribe"> &
    Partial<Pick<FocusLayerStore, "contains">>;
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
      if (next.length === 0 && "activeElement" in document)
        restoreContextDockFocus(storm, (document as Document).activeElement);
    }
  });
  let pressed: { x: number; y: number } | undefined;
  let pointerType = "";
  const layerAllowsDock = (target: EventTarget | null) => {
    const top = layers.snapshot().at(-1);
    return (
      !top ||
      (top.kind !== "leader" &&
        layers.contains?.(
          top.id,
          typeof Element !== "undefined" && target instanceof Element ? target : null,
        ) === true)
    );
  };
  const interact = (event: Event) => {
    if (event.type === "pointerdown") {
      const pointer = event as PointerEvent;
      pressed = { x: pointer.clientX, y: pointer.clientY };
    }
    storm.interact(event);
  };
  const onPointerUp = () => {
    pressed = undefined;
  };
  const onPointerOver = (event: Event) => {
    pointerType = (event as PointerEvent).pointerType;
    if (pointerType !== "touch") {
      storm.pointerOver(event);
      enterContextDock(storm, event as PointerEvent, layerAllowsDock(event.target));
    }
  };
  const onMouseOver = (event: Event) => {
    if (pointerType === "touch") return;
    storm.pointerOver(event);
    enterContextDock(storm, event as MouseEvent, layerAllowsDock(event.target));
  };
  const onPointerOut = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType !== "touch" && pointer.relatedTarget === null)
      storm.pointerOver(event, null);
  };
  const onPointerMove = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType !== "touch") {
      if (pointer.buttons !== 0) {
        if (pressed && Math.hypot(pointer.clientX - pressed.x, pointer.clientY - pressed.y) >= 6)
          storm.interact(new Event("dragstart"));
      } else {
        storm.pointerOver(event);
        storm.move(pointer.clientX, pointer.clientY);
      }
    }
  };
  const onFocusIn = (event: Event) => {
    contextDockFocusIn(storm, event as FocusEvent, layerAllowsDock(event.target));
  };
  const onFocusOut = (event: Event) => contextDockFocusOut(storm, event as FocusEvent);
  const onWindowFocus = () => {
    if (layers.snapshot().length === 0 && "activeElement" in document) {
      restoreContextDockFocus(storm, (document as Document).activeElement);
    }
  };
  const gestures = [
    "keydown",
    "beforeinput",
    "compositionstart",
    "pointerdown",
    "pointercancel",
    "dragstart",
    "scroll",
    "wheel",
  ];
  for (const gesture of gestures) {
    document.addEventListener(gesture, interact, { capture: true, passive: true });
  }
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);
  document.addEventListener("mouseover", onMouseOver, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("pointerover", onPointerOver, true);
  document.addEventListener("pointerout", onPointerOut, true);
  document.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  window.addEventListener("blur", interact);
  window.addEventListener("focus", onWindowFocus);
  window.addEventListener("scroll", interact, { passive: true });
  return () => {
    unsubscribe();
    for (const gesture of gestures) document.removeEventListener(gesture, interact, true);
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("focusout", onFocusOut, true);
    document.removeEventListener("mouseover", onMouseOver, true);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("pointerover", onPointerOver, true);
    document.removeEventListener("pointerout", onPointerOut, true);
    document.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("blur", interact);
    window.removeEventListener("focus", onWindowFocus);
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
