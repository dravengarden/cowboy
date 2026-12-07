import { type RefObject, useLayoutEffect, useState } from "react";
import { UI_DEFAULT_ROOT_PX } from "../../ui";

export type DockDensity = "full" | "compact" | "narrow";

/** Scale-relative design-px breakpoints for PaneControlDock wrapping:
 * - `full`: all 12 controls with icons + keycaps (~570 design px)
 * - `compact`: all 12 controls, two rows
 * - `narrow`: all 12 controls, rows may wrap further */
export const DOCK_FULL_MIN_DESIGN_PX = 595;
export const DOCK_COMPACT_MIN_DESIGN_PX = 365;

export function resolveDockDensity(availablePx: number, rootFontPx: number): DockDensity {
  if (!Number.isFinite(availablePx) || availablePx <= 0) return "full";
  const scale = Number.isFinite(rootFontPx) && rootFontPx > 0 ? rootFontPx / UI_DEFAULT_ROOT_PX : 1;
  const designPx = availablePx / scale;
  if (designPx >= DOCK_FULL_MIN_DESIGN_PX) return "full";
  if (designPx >= DOCK_COMPACT_MIN_DESIGN_PX) return "compact";
  return "narrow";
}

function readRootFontPx(): number {
  const root = globalThis.document?.documentElement;
  if (!root || typeof globalThis.getComputedStyle !== "function") return UI_DEFAULT_ROOT_PX;
  const parsed = Number.parseFloat(globalThis.getComputedStyle(root).fontSize);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : UI_DEFAULT_ROOT_PX;
}

export function useDockDensity(
  hostRef: RefObject<HTMLDivElement | null>,
  override?: DockDensity | undefined,
): DockDensity {
  const [measured, setMeasured] = useState<DockDensity>("full");
  useLayoutEffect(() => {
    if (override) return;
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      const style =
        typeof globalThis.getComputedStyle === "function"
          ? globalThis.getComputedStyle(host)
          : null;
      const pad =
        (style ? Number.parseFloat(style.paddingLeft) || 0 : 0) +
        (style ? Number.parseFloat(style.paddingRight) || 0 : 0);
      const next = resolveDockDensity(Math.max(0, host.clientWidth - pad), readRootFontPx());
      setMeasured((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [hostRef, override]);
  return override ?? measured;
}
