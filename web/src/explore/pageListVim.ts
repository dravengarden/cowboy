import type { KeyboardEvent, MutableRefObject, RefObject } from "react";
import { desktopImeOwnsKey } from "../desktop/commands/imeShortcut";
import type { PageListEntry } from "./ExplorePageList";

function mapVimKeyCode(event: KeyboardEvent): string {
  switch (event.code) {
    case "KeyJ":
      return "j";
    case "KeyK":
      return "k";
    case "KeyH":
      return "h";
    case "KeyL":
      return "l";
    case "KeyD":
      return "d";
    case "KeyU":
      return "u";
    case "KeyF":
      return "f";
    case "KeyB":
      return "b";
    case "KeyG":
      return event.shiftKey ? "G" : "g";
    case "Slash":
      return "/";
    default:
      return event.key;
  }
}

interface PageListVimKeyOptions {
  event: KeyboardEvent;
  vimNavigation: boolean;
  searchable: boolean;
  filtered: readonly PageListEntry[];
  cursorId: string | null;
  listRef: RefObject<HTMLUListElement | null>;
  vimChordRef: MutableRefObject<number | null>;
  clearVimChord: () => void;
  moveCursor: (index: number) => void;
  onSelect: (id: string) => void;
  onVimDismiss?: (() => void) | undefined;
  onVimPrefixChange?: ((armed: boolean) => void) | undefined;
}

export function handlePageListVimKeyDown({
  event,
  vimNavigation,
  searchable,
  filtered,
  cursorId,
  listRef,
  vimChordRef,
  clearVimChord,
  moveCursor,
  onSelect,
  onVimDismiss,
  onVimPrefixChange,
}: PageListVimKeyOptions): void {
  if (!vimNavigation) return;
  if (desktopImeOwnsKey(event.nativeEvent)) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (
    target?.matches("input, textarea, [contenteditable='true']") ||
    target?.closest("[contenteditable='true']")
  ) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      listRef.current?.focus({ preventScroll: true });
    }
    return;
  }
  if (event.metaKey || event.altKey) {
    clearVimChord();
    return;
  }
  const key = mapVimKeyCode(event);
  const cursorIndex = Math.max(
    0,
    filtered.findIndex((page) => page.id === cursorId),
  );
  if (event.repeat && key === "g") {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (vimChordRef.current !== null) {
    if (event.ctrlKey) {
      clearVimChord();
    } else {
      event.preventDefault();
      event.stopPropagation();
      clearVimChord();
      if (key === "g") moveCursor(0);
      return;
    }
  }
  if (event.ctrlKey) {
    const list = listRef.current;
    if (!list) return;
    const lower = key.toLowerCase();
    const direction = lower === "d" || lower === "f" ? 1 : lower === "u" || lower === "b" ? -1 : 0;
    if (direction === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const firstRow = list.querySelector<HTMLElement>("[data-page-id]");
    const rowHeight = firstRow?.getBoundingClientRect().height ?? 52;
    const visibleRows = Math.max(1, Math.floor(list.clientHeight / rowHeight));
    const rowDistance =
      lower === "d" || lower === "u"
        ? Math.max(1, Math.floor(visibleRows / 2))
        : Math.max(1, visibleRows - 1);
    moveCursor(cursorIndex + direction * rowDistance);
    return;
  }
  if (key === "j" || key === "k") {
    event.preventDefault();
    event.stopPropagation();
    moveCursor(cursorIndex + (key === "j" ? 1 : -1));
    return;
  }
  if (key === "g") {
    event.preventDefault();
    event.stopPropagation();
    onVimPrefixChange?.(true);
    vimChordRef.current = globalThis.setTimeout(() => {
      vimChordRef.current = null;
      onVimPrefixChange?.(false);
    }, 1200);
    return;
  }
  if (key === "G") {
    event.preventDefault();
    event.stopPropagation();
    moveCursor(filtered.length - 1);
    return;
  }
  if (key === "l" || key === "Enter") {
    const page = filtered[cursorIndex];
    if (!page) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect(page.id);
    return;
  }
  if (key === "h" && onVimDismiss) {
    event.preventDefault();
    event.stopPropagation();
    onVimDismiss();
    return;
  }
  if (key === "/" && searchable) {
    event.preventDefault();
    event.stopPropagation();
    listRef.current
      ?.closest<HTMLElement>("[data-question-directory]")
      ?.querySelector<HTMLInputElement>("[data-explore-page-search]")
      ?.focus();
  }
}
