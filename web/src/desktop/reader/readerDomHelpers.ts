import { hasContextDockAction } from "../../ui/primitives/layerT/contextDockHosts";

export type ReaderMessageAction = "y" | "Y" | "B" | "L" | "P" | "o";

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
  pin?: boolean;
  resource: boolean;
}

export const ROW = "[data-key][data-desktop-item]";
export const READER_ROWS = `:is(:scope > ${ROW}, :scope > [data-transcript-tool-run] > ${ROW})`;

export function isReaderRow(row: HTMLElement | null, scroller: HTMLElement | null): boolean {
  return !!row && !!scroller && (row.parentElement === scroller || (row.parentElement?.hasAttribute("data-transcript-tool-run") === true && row.parentElement.parentElement === scroller));
}

export const TRANSCRIPT_BODY = "[data-transcript-message-body]";
export const COPY = "[data-message-copy-id]";
export const OPEN_RESOURCE = [
  "[data-transcript-image-frame] img",
  "[data-widget-image]:not(:disabled)",
  "[data-md-root] a[href]:not([href='']):not([href='#'])",
  "[data-md-root] img",
  "[data-transcript-review-chips] button:not(:disabled)",
  "[data-desktop-item-action='default']:not(:disabled)",
].join(", ");

export function transcriptScroller(root: HTMLElement | null) {
  return root?.querySelector<HTMLElement>("[data-desktop-transcript-scroller]") ?? null;
}

export function messageRow(root: HTMLElement | null, key: string) {
  return (
    transcriptScroller(root)?.querySelector<HTMLElement>(
      `${READER_ROWS}[data-key="${CSS.escape(key)}"]`,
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
    pin: row !== null && hasContextDockAction(row, "P"),
    resource: !!openResource(row),
  };
}

export function nearestVisibleMessage(root: HTMLElement | null, delta: -1 | 0 | 1): string | null {
  const scroller = transcriptScroller(root);
  if (!scroller) return null;
  const view = scroller.getBoundingClientRect();
  const dock = root?.querySelector("[data-ui-pane-control-dock-main]");
  const bottom = Math.min(view.bottom, dock?.getBoundingClientRect().top ?? view.bottom);
  const center = (view.top + bottom) / 2;
  let nearest: string | null = null;
  let distance = Infinity;
  let outside: string | null = null;
  let outsideDistance = Infinity;
  for (const row of scroller.querySelectorAll<HTMLElement>(`:scope > ${ROW}`)) {
    if (!row.querySelector(TRANSCRIPT_BODY)) continue;
    const rect = row.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const gap = Math.max(rect.top - center, center - rect.bottom, 0);
    if (rect.bottom <= view.top || rect.top >= bottom) {
      // Enter needs a visible message; the directional keys can acquire
      // the next message beyond a viewport occupied entirely by a card.
      if (
        gap < outsideDistance &&
        ((delta > 0 && rect.top >= bottom) || (delta < 0 && rect.bottom <= view.top))
      ) {
        outsideDistance = gap;
        outside = row.dataset.key ?? null;
      }
      continue;
    }
    if (gap < distance) {
      distance = gap;
      nearest = row.dataset.key ?? null;
    }
  }
  return nearest ?? outside;
}

function bodyForNode(node: Node | null): HTMLElement | null {
  return (
    (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(TRANSCRIPT_BODY) ??
    null
  );
}

/** A pointer drag is an explicit target even if it didn't run the row's click
 * handler. Otherwise only an explicit row cursor, or a visible message, wins. */
export function transcriptVimTarget(
  root: HTMLElement,
  cursorKey: string | null,
  selection: Selection | null,
  requestedRow?: HTMLElement,
): { key: string; body: HTMLElement } | null {
  const scroller = transcriptScroller(root);
  if (!scroller) return null;
  const selected = selection && !selection.isCollapsed ? bodyForNode(selection.anchorNode) : null;
  const selectedRow =
    selected && selected === bodyForNode(selection?.focusNode ?? null)
      ? selected.closest<HTMLElement>(ROW)
      : null;
  const validRow = (row: HTMLElement | null | undefined) =>
    row?.parentElement === scroller && !!row.querySelector(TRANSCRIPT_BODY);
  const explicit = cursorKey === null ? null : messageRow(root, cursorKey);
  const nearest = () => {
    const key = nearestVisibleMessage(root, 0);
    return key === null ? null : messageRow(root, key);
  };
  const row = requestedRow
    ? validRow(requestedRow)
      ? requestedRow
      : null
    : validRow(selectedRow)
      ? selectedRow
      : validRow(explicit)
        ? explicit
        : nearest();
  const body = row?.querySelector<HTMLElement>(TRANSCRIPT_BODY);
  return row?.dataset.key && body ? { key: row.dataset.key, body } : null;
}

/** Use the actual scrollport, not the surrounding pane header or floating
 * dock. DOM Range geometry itself does not take those occlusions into account. */
export function transcriptCaretViewport(root: HTMLElement) {
  const scroller = transcriptScroller(root);
  if (!scroller) return null;
  const rect = scroller.getBoundingClientRect();
  const top = rect.top + scroller.clientTop;
  const left = rect.left + scroller.clientLeft;
  const dock = root.querySelector<HTMLElement>("[data-ui-pane-control-dock-main]");
  const bottom = Math.min(
    top + scroller.clientHeight,
    dock?.getBoundingClientRect().top ?? Infinity,
  );
  return { scroller, top, left, right: left + scroller.clientWidth, bottom };
}

export function selectionBelongsTo(
  body: HTMLElement,
  selection: Selection | null,
): selection is Selection {
  return (
    !!selection?.anchorNode &&
    !!selection.focusNode &&
    body.contains(selection.anchorNode) &&
    body.contains(selection.focusNode)
  );
}
