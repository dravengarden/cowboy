import { createContext, useLayoutEffect, useState } from "react";
import { DESKTOP_EXCLUSIVE_LAYER_SELECTOR, layerVisible } from "./desktopKeyOwnership";

/** UI-only snapshot of the top layer. Keyboard dispatch reads the actual
 * DOM synchronously; this snapshot only keeps legacy keycaps in sync. */
export const DesktopExclusiveLayerContext = createContext<Element | null>(null);

function containsLayer(node: Node): boolean {
  return (
    node instanceof Element &&
    (node.matches(DESKTOP_EXCLUSIVE_LAYER_SELECTOR) ||
      node.querySelector(DESKTOP_EXCLUSIVE_LAYER_SELECTOR) !== null)
  );
}

export function layerMutation(record: MutationRecord, candidates: readonly Element[]): boolean {
  if (record.type === "attributes") {
    const target = record.target;
    if (!(target instanceof Element)) return false;
    // Include previously hidden candidates and layers which just lost their
    // marker; mutations within ordinary layer content cannot change ownership.
    if (candidates.some((layer) => target.contains(layer))) return true;
    return target.matches(DESKTOP_EXCLUSIVE_LAYER_SELECTOR);
  }
  return [...record.addedNodes, ...record.removedNodes].some(containsLayer);
}

/** Observe layer creation/removal/visibility, not general workspace render
 * state. The provider publishes only a changed topmost layer identity. */
export function useDesktopExclusiveLayer(): Element | null {
  const [top, setTop] = useState<Element | null>(null);
  useLayoutEffect(() => {
    let current: Element | null = null;
    let candidates: Element[] = [];
    let frame: number | null = null;
    const sync = () => {
      frame = null;
      candidates = [...document.querySelectorAll(DESKTOP_EXCLUSIVE_LAYER_SELECTOR)];
      const next = candidates.findLast(layerVisible) ?? null;
      if (next !== current) {
        current = next;
        setTop(next);
      }
    };
    sync();
    const observer = new MutationObserver((records) => {
      if (frame === null && records.some((record) => layerMutation(record, candidates))) {
        frame = requestAnimationFrame(sync);
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "hidden",
        "inert",
        "data-ui-confirm-layer",
        "data-desktop-exclusive",
        "data-desktop-shortcut-scope",
        "aria-hidden",
        "data-ui-exclusive-layer",
        "data-ui-modal-top",
        "role",
        "class",
        "style",
      ],
    });
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);
  return top;
}

export function desktopKeycapLayerLive(top: Element | null, owner: Element | null): boolean {
  return top === null || (!!owner && top.contains(owner));
}
