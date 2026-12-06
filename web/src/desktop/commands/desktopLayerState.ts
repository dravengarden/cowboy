import { createContext, useLayoutEffect, useState } from "react";
import { DESKTOP_EXCLUSIVE_LAYER_SELECTOR, exclusiveLayers } from "./desktopKeyOwnership";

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

function layerMutation(record: MutationRecord, top: Element | null): boolean {
  if (record.type === "attributes") {
    const target = record.target;
    if (top !== null && target.contains(top)) return true;
    if (!(target instanceof Element)) return false;
    if (record.attributeName === "class" || record.attributeName === "style") {
      return target.matches(DESKTOP_EXCLUSIVE_LAYER_SELECTOR);
    }
    return containsLayer(target);
  }
  return [...record.addedNodes, ...record.removedNodes].some(containsLayer);
}

/** Observe layer creation/removal/visibility, not general workspace render
 * state. The provider publishes only a changed topmost layer identity. */
export function useDesktopExclusiveLayer(): Element | null {
  const [top, setTop] = useState<Element | null>(null);
  useLayoutEffect(() => {
    let current: Element | null = null;
    const sync = () => {
      const next = exclusiveLayers().at(-1) ?? null;
      if (next !== current) {
        current = next;
        setTop(next);
      }
    };
    sync();
    const observer = new MutationObserver((records) => {
      if (records.some((record) => layerMutation(record, current))) sync();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "hidden",
        "aria-hidden",
        "data-ui-exclusive-layer",
        "data-ui-modal-top",
        "role",
        "class",
        "style",
      ],
    });
    return () => observer.disconnect();
  }, []);
  return top;
}

export function desktopKeycapLayerLive(top: Element | null, owner: Element | null): boolean {
  return top === null || (!!owner && top.contains(owner));
}
