import { useSyncExternalStore } from "react";
import { UI_DEFAULT_ROOT_PX } from "../tokens/designTokens";

/**
 * The global font scale (L50) as a factor of the design scale: root font
 * size / `UI_DEFAULT_ROOT_PX`. Use it where a component compares measured CSS
 * px against design-px thresholds (`uiSize` covers styles, not JS maths).
 *
 * The root font size changes through `<html>` style/class (the scale setting)
 * or a media query (window resize); `ResizeObserver` on `<html>` sees neither
 * when the width stays put, so this watches both directly.
 */
function readScale(): number {
  if (typeof document === "undefined") return 1;
  const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(root) && root > 0 ? root / UI_DEFAULT_ROOT_PX : 1;
}

let current = typeof document === "undefined" ? 1 : readScale();
const listeners = new Set<() => void>();
let teardown: (() => void) | null = null;

function refresh(): void {
  const next = readScale();
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof document !== "undefined") {
    current = readScale();
    const observer =
      typeof MutationObserver === "undefined" ? undefined : new MutationObserver(refresh);
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class"],
    });
    window.addEventListener("resize", refresh);
    teardown = () => {
      observer?.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      teardown?.();
      teardown = null;
    }
  };
}

const snapshot = (): number => current;
const serverSnapshot = (): number => 1;

/** Root font size / design root (1 at the default scale). */
export function useUiScale(): number {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
