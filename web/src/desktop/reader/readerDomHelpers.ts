import { hasContextDockAction } from "../../ui/primitives/layerT/contextDockHosts";

export type ReaderMessageAction = "y" | "Y" | "B" | "L" | "o";

/** A stale reading kept after compaction is not live context usage. */
export function compactContextPercent(
  reading: { used: number; size: number; stale: boolean } | undefined,
): number | undefined {
  if (
    !reading ||
    reading.stale ||
    !(reading.size > 0) ||
    !Number.isFinite(reading.size) ||
    !Number.isFinite(reading.used)
  )
    return undefined;
  return reading.used > 0
    ? Math.max(1, Math.round(Math.min(100, (reading.used / reading.size) * 100)))
    : 0;
}

export interface ReaderMessageCursor {
  id: string;
  key: string;
  /** The jump counter counts messages, not intervening tool and task cards. */
  index: number | undefined;
  total: number;
  actions: readonly ReaderMessageAction[];
}

export interface ReaderItemCapabilities {
  copy: boolean;
  fork: boolean;
  resource: boolean;
}

export const ROW = "[data-key][data-desktop-item]";
export const COPY = "[data-message-copy-id]";
export const OPEN_RESOURCE = [
  "[data-transcript-image-frame] img",
  "[data-widget-image]:not(:disabled)",
  "[data-md-root] a[href]:not([href='']):not([href='#'])",
  "[data-md-root] img",
  "[data-desktop-item-action='default']:not(:disabled)",
].join(", ");

export function transcriptScroller(root: HTMLElement | null) {
  return root?.querySelector<HTMLElement>("[data-desktop-transcript-scroller]") ?? null;
}

export function messageRow(root: HTMLElement | null, key: string) {
  return (
    transcriptScroller(root)?.querySelector<HTMLElement>(
      `:scope > ${ROW}[data-key="${CSS.escape(key)}"]`,
    ) ?? null
  );
}

export function openResource(row: HTMLElement | null): HTMLElement | undefined {
  return [...(row?.querySelectorAll<HTMLElement>(OPEN_RESOURCE) ?? [])].find(
    (resource) =>
      !resource.closest("[hidden], [inert], [aria-hidden='true']") &&
      !resource.matches("[aria-disabled='true']") &&
      resource.getClientRects().length > 0 &&
      // Markdown's image renderer opens a lightbox; decorative images do not.
      (!resource.matches("img") || getComputedStyle(resource).cursor === "zoom-in"),
  );
}

export function itemCapabilities(row: HTMLElement | null): ReaderItemCapabilities {
  return {
    copy: !!row?.querySelector(COPY),
    fork: row !== null && hasContextDockAction(row, "B"),
    resource: !!openResource(row),
  };
}
