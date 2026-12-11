import {
  type DockRect,
  intersectDockBounds,
  placeContextDock,
} from "../ui/primitives/layerT/contextDockPlacement";
import { tooltipViewportPadding } from "../ui/primitives/layerT/tooltipSurface";

export interface SidebarPeekPosition {
  side: "bottom" | "top";
  left: number;
  top: number;
  width: number;
  extensionHeight: number;
  showDetails: boolean;
}

/** A joined card has the exact width of its real title row. Check all four
 * edges of the scrollport, then try below and above with zero attachment
 * gap. Unlike an exterior dock it cannot slide sideways away from its row.
 * On a very short pane keep the joined footer, never clip a copy target. */
export function placeSidebarPeek(
  row: DockRect,
  bounds: DockRect,
  detailHeight: number,
  footerHeight: number,
): SidebarPeekPosition | null {
  if (
    row.left < bounds.left ||
    row.right > bounds.right ||
    row.top < bounds.top ||
    row.bottom > bounds.bottom
  )
    return null;
  const width = row.right - row.left;
  const rail = { ...bounds, left: row.left, right: row.right };
  const place = (height: number, showDetails: boolean): SidebarPeekPosition | null => {
    const pos = placeContextDock(row, { width, height }, rail, "bottom-start", 0);
    if (!pos) return null;
    const side = pos.placement === "top-start" ? "top" : "bottom";
    return {
      side,
      left: row.left,
      top: side === "top" ? pos.top : row.top,
      width,
      extensionHeight: height,
      showDetails,
    };
  };
  return place(detailHeight + footerHeight, true) ?? place(footerHeight, false);
}

const SIDEBAR_SCROLLPORT = "ul.MuiList-root, [data-desktop-region='sessions.list']";

function sidebarPeekBounds(boundary: HTMLElement | null): DockRect {
  // A joined frame occupies the real row inset (even at x=6), not a second
  // tooltip inset. A header at the bottom of a real scrollport is allowed
  // to reach the Status Bar itself; only its extension must fit above it.
  const statusTop = document
    .querySelector("[data-desktop-status-line]")
    ?.getBoundingClientRect().top;
  const viewport = {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: boundary
      ? Math.min(window.innerHeight, statusTop ?? window.innerHeight)
      : window.innerHeight - tooltipViewportPadding().bottom,
  };
  if (!boundary) return viewport;
  const rect = boundary.getBoundingClientRect();
  const left = rect.left + boundary.clientLeft;
  const top = rect.top + boundary.clientTop;
  return intersectDockBounds(viewport, {
    left,
    top,
    right: left + boundary.clientWidth,
    bottom: top + boundary.clientHeight,
  });
}

/** Only the expanded card allocates geometry work. A fixed portal includes
 * a transparent header-sized slot over the real row, so its frame can span
 * the union without lifting content-visibility/paint containment on the list. */
export function observeSidebarPeekPosition(
  surface: HTMLElement,
  anchor: HTMLElement,
  onPlacement: (position: SidebarPeekPosition | null, extension: DockRect | null) => void,
) {
  const boundary = anchor.closest<HTMLElement>(SIDEBAR_SCROLLPORT);
  const details = surface.querySelector<HTMLElement>("[data-ui-context-dock-info]");
  const footer = surface.querySelector<HTMLElement>("[data-sidebar-peek-footer]");
  let frame: number | null = null;
  let appliedWidth: number | undefined;
  let appliedPosition: SidebarPeekPosition | null = null;
  const schedule = () => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      update();
    });
  };
  const update = () => {
    if (!anchor.isConnected || !surface.isConnected) return;
    const row = anchor.getBoundingClientRect();
    const bounds = sidebarPeekBounds(boundary);
    // CSSOM rounds fractional pixel strings (e.g. 187.84999 -> 187.85).
    // Track the numeric row width instead of comparing serialized CSS.
    if (appliedWidth !== row.width) {
      appliedWidth = row.width;
      surface.style.width = `${row.width}px`;
    }
    // The compact fallback measures its hidden, absolutely positioned
    // detail content at the same width, so resizing can recover full Peek.
    const pos = placeSidebarPeek(
      row,
      bounds,
      details?.getBoundingClientRect().height ?? 0,
      footer?.getBoundingClientRect().height ?? 0,
    );
    if (!pos) {
      if (appliedPosition) {
        appliedPosition = null;
        surface.style.visibility = "hidden";
        onPlacement(null, null);
      }
      return;
    }
    const height = `${row.height}px`;
    if (surface.style.getPropertyValue("--sidebar-peek-header-height") !== height)
      surface.style.setProperty("--sidebar-peek-header-height", height);
    if (appliedPosition?.left !== pos.left) surface.style.left = `${pos.left}px`;
    if (appliedPosition?.top !== pos.top) surface.style.top = `${pos.top}px`;
    if (appliedPosition?.side !== pos.side) surface.dataset.sidebarPeekPlacement = pos.side;
    if (appliedPosition?.showDetails !== pos.showDetails) {
      surface.toggleAttribute("data-sidebar-peek-footer-only", !pos.showDetails);
      if (details) details.inert = !pos.showDetails;
    }
    if (!appliedPosition) surface.style.visibility = "visible";
    appliedPosition = pos;
    onPlacement(pos, {
      left: row.left,
      right: row.right,
      top: pos.side === "top" ? pos.top : row.bottom,
      bottom: pos.side === "top" ? row.top : row.bottom + pos.extensionHeight,
    });
  };
  schedule();
  const observer = new ResizeObserver(schedule);
  observer.observe(anchor);
  if (boundary) observer.observe(boundary);
  if (details) observer.observe(details);
  if (footer) observer.observe(footer);
  window.addEventListener("resize", schedule);
  document.addEventListener("scroll", schedule, true);
  return () => {
    if (frame !== null) cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener("resize", schedule);
    document.removeEventListener("scroll", schedule, true);
    surface.style.visibility = "hidden";
    onPlacement(null, null);
  };
}
