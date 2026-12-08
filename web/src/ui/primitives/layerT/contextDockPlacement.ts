/** All coordinates are viewport CSS pixels. Unlike Popper's alt-axis
 * preventOverflow, an exterior placement must never slide over its anchor. */
export type ContextDockPlacement =
  | "bottom-end"
  | "top-end"
  | "right-start"
  | "left-start"
  | "bottom-start"
  | "top-start";

export const CONTEXT_DOCK_GAP = 5;

export interface DockRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface DockSize {
  width: number;
  height: number;
}

interface ExteriorPosition {
  placement: ContextDockPlacement;
  left: number;
  top: number;
}

const opposite: Record<ContextDockPlacement, ContextDockPlacement> = {
  "bottom-end": "top-end",
  "top-end": "bottom-end",
  "bottom-start": "top-start",
  "top-start": "bottom-start",
  "right-start": "left-start",
  "left-start": "right-start",
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export function intersectDockBounds(a: DockRect, b: DockRect): DockRect {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

function intersects(a: DockRect, b: DockRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Try the requested edge, its opposite, then the perpendicular pair.
 * Clamp only parallel to the edge. The full measured footprint (including
 * any reserved caption space) must fit; return null rather than covering
 * the host, painting over the status bar or detaching from the visible row.
 */
export function placeContextDock(
  anchor: DockRect,
  size: DockSize,
  bounds: DockRect,
  preferred: ContextDockPlacement,
): ExteriorPosition | null {
  const { width, height } = size;
  if (
    !intersects(anchor, bounds) ||
    width <= 0 ||
    height <= 0 ||
    width > bounds.right - bounds.left ||
    height > bounds.bottom - bounds.top
  )
    return null;
  const vertical = preferred.startsWith("top") || preferred.startsWith("bottom");
  const candidates: ContextDockPlacement[] = [
    preferred,
    opposite[preferred],
    ...(vertical
      ? (["right-start", "left-start"] as const)
      : (["bottom-start", "top-start"] as const)),
  ];
  for (const placement of candidates) {
    const side = placement.split("-")[0];
    const end = placement.endsWith("-end");
    let left: number;
    let top: number;
    if (side === "bottom" || side === "top") {
      left = clamp(end ? anchor.right - width : anchor.left, bounds.left, bounds.right - width);
      top =
        side === "bottom"
          ? anchor.bottom + CONTEXT_DOCK_GAP
          : anchor.top - height - CONTEXT_DOCK_GAP;
    } else {
      top = clamp(anchor.top, bounds.top, bounds.bottom - height);
      left =
        side === "right" ? anchor.right + CONTEXT_DOCK_GAP : anchor.left - width - CONTEXT_DOCK_GAP;
    }
    if (
      left >= bounds.left &&
      top >= bounds.top &&
      left + width <= bounds.right &&
      top + height <= bounds.bottom
    )
      return { placement, left, top };
  }
  return null;
}
