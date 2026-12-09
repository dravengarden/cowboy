import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { DocumentBlock } from "./blockSegmenter";
import { tableRowKey } from "./translationModel";

interface ScrollAnchor {
  index: number;
  tableRow?: string;
  top: number;
  scrollTop: number;
}

function firstIntersecting(rows: readonly (HTMLElement | null)[], length: number, top: number) {
  // Sorted, mounted block rows. A long document must not read every preceding
  // row's layout on each scroll event.
  let lo = 0,
    hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const row = rows[mid];
    if (row && row.getBoundingClientRect().bottom > top) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function sameIndices(a: readonly number[], b: readonly number[]) {
  return a.length === b.length && a.every((n, i) => n === b[i]);
}
function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  return a.size === b.size && [...a].every((key) => b.has(key));
}

function firstVisibleTableRow(row: HTMLElement, top: number) {
  return [...row.querySelectorAll<HTMLElement>("[data-doc-table-row]")].find(
    (tr) => tr.getBoundingClientRect().bottom > top,
  );
}

/** The scrollport (not the window) determines comparison layout and priority. */
export function useDocViewport(blocks: readonly DocumentBlock[]) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const anchor = useRef<ScrollAnchor | null>(null);
  const [visible, setVisible] = useState<number[]>([]);
  const [tableRows, setTableRows] = useState<ReadonlySet<string>>(new Set());
  const [wide, setWide] = useState(false);
  const capture = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller || anchor.current) return;
    const bounds = scroller.getBoundingClientRect();
    const index = firstIntersecting(rowRefs.current, blocks.length, bounds.top);
    const row = rowRefs.current[index];
    if (!row || row.getBoundingClientRect().top >= bounds.bottom) return;
    const tr = firstVisibleTableRow(row, bounds.top);
    // In a large table one block can span several screens. Anchor the actual
    // EN/ZH logical row rather than the table's offscreen top.
    const actual = tr && tr.getBoundingClientRect().top < bounds.bottom ? tr : row;
    anchor.current = {
      index,
      top: actual.getBoundingClientRect().top,
      scrollTop: scroller.scrollTop,
      ...(actual !== row && tr?.dataset.docTableRow !== undefined
        ? {
            tableRow: `${tr.dataset.docTableRow}:${tr.hasAttribute("data-translation-row") ? "zh" : "en"}`,
          }
        : {}),
    };
  }, [blocks.length]);
  const restore = useCallback(() => {
    const captured = anchor.current;
    anchor.current = null;
    const scroller = scrollRef.current;
    if (!captured || !scroller) return;
    // A manual scroll between scheduling and commit must win.
    if (Math.abs(scroller.scrollTop - captured.scrollTop) > 1) return;
    const row = rowRefs.current[captured.index];
    if (!row) return;
    const [tableRow, lang] = captured.tableRow?.split(":") ?? [];
    const target =
      tableRow === undefined
        ? row
        : ([...row.querySelectorAll<HTMLElement>("[data-doc-table-row]")].find(
            (tr) =>
              tr.dataset.docTableRow === tableRow &&
              tr.hasAttribute("data-translation-row") === (lang === "zh"),
          ) ?? row);
    scroller.scrollTop += target.getBoundingClientRect().top - captured.top;
  }, []);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    let frame = 0;
    function measure() {
      frame = 0;
      if (!scroll) return;
      const bounds = scroll.getBoundingClientRect();
      const next: number[] = [];
      const table = new Set<string>();
      if (bounds.height > 0 && bounds.width > 0) {
        const below = bounds.bottom + bounds.height;
        const start = firstIntersecting(rowRefs.current, blocks.length, bounds.top);
        for (let i = start; i < blocks.length; i++) {
          const row = rowRefs.current[i];
          if (!row) continue;
          const rect = row.getBoundingClientRect();
          if (rect.top >= below) break;
          if (rect.bottom <= bounds.top) continue;
          next.push(i);
          if (blocks[i]?.table) {
            for (const tr of row.querySelectorAll<HTMLElement>("[data-doc-table-row]")) {
              const rect = tr.getBoundingClientRect();
              if (rect.top >= below) break;
              if (rect.bottom > bounds.top)
                table.add(tableRowKey(i, Number(tr.dataset.docTableRow)));
            }
          }
        }
      }
      setVisible((previous) => (sameIndices(previous, next) ? previous : next));
      setTableRows((previous) => (sameSet(previous, table) ? previous : table));
      setWide(scroll.clientWidth >= 960);
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    scroll.addEventListener("scroll", schedule, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    resize?.observe(scroll);
    if (contentRef.current) resize?.observe(contentRef.current);
    measure();
    return () => {
      scroll.removeEventListener("scroll", schedule);
      resize?.disconnect();
      cancelAnimationFrame(frame);
      anchor.current = null;
    };
  }, [blocks]);
  return { scrollRef, contentRef, rowRefs, visible, tableRows, wide, capture, restore };
}
