import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { claimClipboardEpoch, copyText, isCurrentClipboardEpoch } from "../../clipboard";
import { notify } from "../../store";
import { clearDesktopCount } from "../commands/desktopCountBuffer";
import { clearSpatialSurfaceG } from "../commands/desktopSurfaceKeydown";
import {
  exclusiveLayerOpen,
  inOwnKeysRegion,
  isBareKey,
  isBrowserChord,
  isKeyOwnedElsewhere,
} from "../commands/desktopKeyOwnership";
import { isModifierKey } from "../commands/desktopCommandHelpers";
import { shortcutKey } from "../commands/imeShortcut";
import { writeVimRegister } from "../vim/vimRegister";
import {
  messageRow,
  selectionBelongsTo,
  transcriptCaretViewport,
  transcriptVimTarget,
  TRANSCRIPT_BODY,
} from "./readerDomHelpers";
import { TranscriptTextMap } from "./transcriptTextMap";
import {
  commitTranscriptSearch,
  initialTranscriptVimState,
  type MotionRect,
  stepTranscriptVim,
  type TranscriptMotionGeometry,
  type TranscriptVimState,
  TranscriptVimText,
  transcriptYankRange,
  transcriptYankText,
} from "./transcriptVimMotions";
import {
  createTranscriptVimOverlayStore,
  type TranscriptCaretPaint,
  type TranscriptVimOverlaySource,
  transcriptVimStatus,
} from "./transcriptVimSelectStore";

const SEARCH = "[data-transcript-vim-search]";

function inSearch(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(SEARCH) !== null;
}

export function transcriptVimEntryKey(event: KeyboardEvent): boolean {
  // Global product letters fold case; the reader's v and V deliberately do
  // not. The root's lower-case v claim is the dispatcher's only exception.
  return isBareKey(event) && !event.shiftKey && shortcutKey(event) === "v";
}

export function transcriptVimMotionKey(
  event: KeyboardEvent,
  pending: TranscriptVimState["pending"],
): string | null {
  const key = shortcutKey(event);
  if (key === null || isModifierKey(key)) return null;
  if (event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey) {
    if (key === "d" || key === "u") return "Ctrl+" + key;
  }
  if (!isBareKey(event)) return null;
  if (event.shiftKey && event.code === "BracketLeft") return "{";
  if (event.shiftKey && event.code === "BracketRight") return "}";
  if (pending && /^[fFtT]$/.test(pending)) {
    const produced = event.key;
    // A find consumes a character, not an application shortcut. Prefer the
    // produced Unicode character to its physical identity when available.
    if (Array.from(produced).length === 1 && produced !== "\u0000") return produced;
  }
  return key;
}

function geometryFor(
  root: HTMLElement,
  map: TranscriptTextMap,
  doc: TranscriptVimText,
): TranscriptMotionGeometry {
  const cache = new Map<number, MotionRect | null>();
  const view = transcriptCaretViewport(root);
  return {
    pageHeight: view ? view.bottom - view.top : 0,
    charRect(offset) {
      if (!cache.has(offset)) cache.set(offset, map.charRect(offset, doc.next(offset)));
      return cache.get(offset) ?? null;
    },
  };
}

function entryHead(root: HTMLElement, map: TranscriptTextMap, doc: TranscriptVimText): number {
  const view = transcriptCaretViewport(root);
  const first = map.charRect(0, doc.next(0));
  if (!view || !first || first.bottom > view.top) return 0;
  // A tall reply may already span several screens. Start near the visible
  // reading position instead of snapping to its oldest paragraph.
  let low = 0;
  let high = doc.offsets.length - 2;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const offset = doc.offsets[mid]!;
    const rect = map.charRect(offset, doc.next(offset));
    if (!rect) return 0;
    if (rect.bottom > view.top) high = mid;
    else low = mid + 1;
  }
  return doc.offsets[low] ?? 0;
}

function adoptSelection(map: TranscriptTextMap, selection: Selection | null) {
  if (!selectionBelongsTo(map.root, selection) || selection.isCollapsed) return undefined;
  const anchor = map.domPointToOffset(selection.anchorNode!, selection.anchorOffset);
  const focus = map.domPointToOffset(selection.focusNode!, selection.focusOffset);
  return anchor === null || focus === null ? undefined : { anchor, focus };
}

function syncSelection(
  map: TranscriptTextMap,
  doc: TranscriptVimText,
  state: TranscriptVimState,
  geometry: TranscriptMotionGeometry,
): void {
  const selection = map.root.ownerDocument.getSelection();
  if (!selection) return;
  if (state.mode === "caret") {
    if (selectionBelongsTo(map.root, selection)) selection.removeAllRanges();
    return;
  }
  const { from, to, backwards } = transcriptYankRange(doc, state, geometry);
  const start = map.offsetToDomPoint(from);
  const end = map.offsetToDomPoint(to, "backward");
  if (!start || !end || !map.root.contains(start.node) || !map.root.contains(end.node)) return;
  const [anchor, focus] = backwards ? [end, start] : [start, end];
  try {
    selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  } catch {
    // A streamed Markdown replacement can invalidate a boundary. The active
    // mutation observer remaps/resynchronizes it on the next frame.
  }
}

function offsetScroll(rect: MotionRect, bounds: MotionRect, axis: "x" | "y"): number {
  const start = axis === "x" ? rect.left : rect.top;
  const end = axis === "x" ? rect.right : rect.bottom;
  const min = (axis === "x" ? bounds.left : bounds.top) + 3;
  const max = (axis === "x" ? bounds.right : bounds.bottom) - 3;
  if (start < min) return start - min;
  if (end > max) return end - max;
  return 0;
}

function elementBounds(el: HTMLElement): MotionRect {
  const rect = el.getBoundingClientRect();
  const top = rect.top + el.clientTop;
  const left = rect.left + el.clientLeft;
  return { top, left, bottom: top + el.clientHeight, right: left + el.clientWidth };
}

function clipped(style: string): boolean {
  return /^(?:auto|scroll|hidden|clip)$/.test(style);
}

/** First reveal inside a code/table scroller, then inside the transcript's
 * column-reverse scrollport. Never scroll the enclosing workspace/window. */
function revealCaret(
  root: HTMLElement,
  map: TranscriptTextMap,
  doc: TranscriptVimText,
  head: number,
) {
  const view = transcriptCaretViewport(root);
  const point = map.offsetToDomPoint(head);
  if (!view || !point) return;
  let rect = map.charRect(head, doc.next(head));
  if (!rect) {
    // content-visibility:auto code chunks may not have laid out any glyphs
    // yet. Bring the containing chunk near the reader, then measure again.
    point.node.parentElement?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
    rect = map.charRect(head, doc.next(head));
  }
  for (
    let el = point.node.parentElement;
    el && el !== view.scroller && rect;
    el = el.parentElement
  ) {
    const style = getComputedStyle(el);
    const x = clipped(style.overflowX) && el.scrollWidth > el.clientWidth;
    const y = clipped(style.overflowY) && el.scrollHeight > el.clientHeight;
    if (!x && !y) continue;
    const bounds = elementBounds(el);
    if (x) el.scrollLeft += offsetScroll(rect, bounds, "x");
    if (y) el.scrollTop += offsetScroll(rect, bounds, "y");
    rect = map.charRect(head, doc.next(head));
  }
  if (!rect) return;
  const previous = view.scroller.scrollTop;
  view.scroller.scrollTop += offsetScroll(rect, view, "y");
  if (view.scroller.scrollTop !== previous) {
    // A caret-driven scroll is explicit reading intent, not browser
    // compensation. Save the detached anchor before streaming or a dock
    // resize can restore the earlier reading position.
    window.dispatchEvent(new Event("cowboy:transcript-save-viewport"));
  }
}

function caretPaint(
  root: HTMLElement,
  map: TranscriptTextMap,
  doc: TranscriptVimText,
  head: number,
): TranscriptCaretPaint | null {
  const rect = map.charRect(head, doc.next(head));
  const element = map.offsetToDomPoint(head)?.node.parentElement;
  const view = transcriptCaretViewport(root);
  if (!rect || !element || !view) return null;
  const ink = getComputedStyle(element);
  const width = rect.width || (Number.parseFloat(ink.fontSize) || rect.height) * 0.5;
  const bounds: MotionRect = { ...view };
  // Range's rects can extend past a horizontally clipped code/table. Paint
  // only the visible part of a glyph, including on a manual scroll.
  for (let el: HTMLElement | null = element; el && el !== view.scroller; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (clipped(style.overflowX) || clipped(style.overflowY)) {
      const box = elementBounds(el);
      if (clipped(style.overflowX)) {
        bounds.left = Math.max(bounds.left, box.left);
        bounds.right = Math.min(bounds.right, box.right);
      }
      if (clipped(style.overflowY)) {
        bounds.top = Math.max(bounds.top, box.top);
        bounds.bottom = Math.min(bounds.bottom, box.bottom);
      }
    }
  }
  if (
    rect.left + width <= bounds.left ||
    rect.left >= bounds.right ||
    rect.top >= bounds.bottom ||
    rect.bottom <= bounds.top
  )
    return null;
  const host = root.getBoundingClientRect();
  const inset = [
    Math.max(0, bounds.top - rect.top),
    Math.max(0, rect.left + width - bounds.right),
    Math.max(0, rect.bottom - bounds.bottom),
    Math.max(0, bounds.left - rect.left),
  ];
  return {
    left: rect.left - host.left - root.clientLeft,
    top: rect.top - host.top - root.clientTop,
    width,
    height: rect.height,
    glyph: map.sliceText(head, doc.next(head)).replace(/^[\s]+$/u, ""),
    onSolid: map.root.hasAttribute("data-user-bubble"),
    fontFamily: ink.fontFamily,
    fontSize: ink.fontSize,
    fontWeight: ink.fontWeight,
    fontStyle: ink.fontStyle,
    letterSpacing: ink.letterSpacing,
    clipPath: `inset(${inset.map((px) => `${px}px`).join(" ")})`,
  };
}

interface SelectionSessionOptions {
  root: HTMLElement;
  sessionId: string;
  projection: string;
  key: string;
  map: TranscriptTextMap;
  selection: Selection | null;
  onExit: (session: TranscriptVimSession) => void;
}

/** One short-lived DOM owner. Only entry allocates it, and only its active
 * overlay and the status line subscribe to cursor/mode changes. The message
 * tree never re-renders for each motion. */
class TranscriptVimSession implements TranscriptVimOverlaySource {
  readonly sessionId: string;
  readonly projection: string;
  readonly key: string;
  private readonly root: HTMLElement;
  private readonly onExit: SelectionSessionOptions["onExit"];
  private map: TranscriptTextMap;
  private doc: TranscriptVimText;
  private state: TranscriptVimState;
  private readonly overlay = createTranscriptVimOverlayStore();
  private searching = false;
  private dirty = false;
  private layoutDirty = false;
  private disposed = false;
  private frame = 0;
  private unbind: (() => void) | undefined;
  private resize: ResizeObserver | undefined;
  readonly snapshot = this.overlay.snapshot;
  readonly subscribe = this.overlay.subscribe;

  constructor({
    root,
    sessionId,
    projection,
    key,
    map,
    selection,
    onExit,
  }: SelectionSessionOptions) {
    this.root = root;
    this.sessionId = sessionId;
    this.projection = projection;
    this.key = key;
    this.map = map;
    this.onExit = onExit;
    this.doc = new TranscriptVimText(map.text, map.blocks);
    const adopted = adoptSelection(map, selection);
    this.state = initialTranscriptVimState(
      this.doc,
      adopted?.focus ?? entryHead(root, map, this.doc),
      adopted,
    );
  }

  get pending() {
    return this.state.pending;
  }

  get mode() {
    return this.state.mode;
  }

  bind() {
    const { root } = this;
    const schedule = this.schedule;
    const dismiss = () => this.exit(false);
    const onPointer = (event: PointerEvent) => {
      // A real mouse drag/click returns to native reading and selection.
      if (!inSearch(event.target) || !root.contains(event.target as Node)) dismiss();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (
        event.relatedTarget === root ||
        (inSearch(event.relatedTarget) && root.contains(event.relatedTarget as Node))
      )
        return;
      dismiss();
    };
    const observer = new MutationObserver((records) => {
      if (
        !root.contains(this.map.root) ||
        records.some(({ target }) => this.map.root.contains(target))
      ) {
        this.dirty = true;
        schedule();
      }
    });
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden", "aria-hidden", "inert"],
    });
    if (typeof ResizeObserver === "function") {
      this.resize = new ResizeObserver(this.layoutChanged);
      this.resize.observe(root);
      this.resize.observe(this.map.root);
      const view = transcriptCaretViewport(root);
      if (view) this.resize.observe(view.scroller);
      const dock = root.querySelector("[data-ui-pane-control-dock-main]");
      if (dock) this.resize.observe(dock);
    }
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", this.layoutChanged);
    root.addEventListener("focusout", onFocusOut);
    root.addEventListener("scroll", schedule, { capture: true, passive: true });
    this.unbind = () => {
      observer.disconnect();
      this.resize?.disconnect();
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", this.layoutChanged);
      root.removeEventListener("focusout", onFocusOut);
      root.removeEventListener("scroll", schedule, true);
    };
    this.render(true, true);
  }

  private layoutChanged = () => {
    this.layoutDirty = true;
    this.schedule();
  };

  private schedule = () => {
    if (this.frame || this.disposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const resized = this.layoutDirty;
      const changed = this.dirty || resized;
      this.layoutDirty = false;
      if (this.refresh()) this.render(changed && !this.searching, resized && !this.searching);
    });
  };

  private refresh(): boolean {
    if (this.disposed) return false;
    const body = messageRow(this.root, this.key)?.querySelector<HTMLElement>(TRANSCRIPT_BODY);
    if (!body) {
      this.exit(false);
      return false;
    }
    if (!this.dirty && this.map.root === body) return true;
    this.dirty = false;
    const previous = this.map;
    const map = new TranscriptTextMap(body);
    if (!map.text.trim()) {
      this.exit(false);
      return false;
    }
    const doc = new TranscriptVimText(map.text, map.blocks);
    const remap = (offset: number) => {
      if (map.text.startsWith(previous.text.slice(0, offset + 1))) return doc.head(offset);
      const point = previous.offsetToDomPoint(offset);
      const mapped = point && map.domPointToOffset(point.node, point.offset);
      return doc.head(mapped ?? offset);
    };
    this.state = {
      ...this.state,
      head: remap(this.state.head),
      anchor: remap(this.state.anchor),
      desiredX: null,
      desiredColumn: null,
    };
    if (previous.root !== body) {
      this.resize?.unobserve(previous.root);
      this.resize?.observe(body);
    }
    this.map = map;
    this.doc = doc;
    return true;
  }

  private render(selection: boolean, reveal: boolean) {
    if (this.disposed) return;
    const { state, root, map, doc } = this;
    if (reveal) revealCaret(root, map, doc, state.head);
    if (selection) syncSelection(map, doc, state, geometryFor(root, map, doc));
    transcriptVimStatus.set(this, {
      sessionId: this.sessionId,
      mode: state.mode,
      count: state.count,
      pending: state.pending,
      searching: this.searching,
    });
    this.overlay.publish({
      mode: state.mode,
      caret: caretPaint(root, map, doc, state.head),
      search: this.searching ? state.search : null,
    });
  }

  press(key: string, repeat = false) {
    if (!this.refresh() || this.searching) return;
    if (
      repeat &&
      (this.state.pending !== null || /^(?:[0-9gFftTyvVqiao/]|Escape|Enter)$/.test(key))
    )
      return;
    const geometry = geometryFor(this.root, this.map, this.doc);
    const { state, effect } = stepTranscriptVim(this.doc, this.state, key, geometry);
    this.state = state;
    if (effect === "exit") this.exit(true);
    else if (effect === "search") {
      this.searching = true;
      this.render(false, false);
    } else if (effect === "yank") {
      this.yank(geometry);
    } else this.render(true, true);
  }

  private yank(geometry: TranscriptMotionGeometry) {
    const range = transcriptYankRange(this.doc, this.state, geometry);
    const value = transcriptYankText(this.doc, range);
    writeVimRegister(value, range.linewise);
    if (this.state.mode !== "caret") this.exit(true);
    else this.render(false, false);
    const epoch = claimClipboardEpoch();
    void copyText(value, epoch).then((ok) => {
      if (isCurrentClipboardEpoch(epoch))
        notify(
          ok ? "Copied selection" : "Selection saved to Vim register; clipboard unavailable",
          ok ? "info" : "warning",
        );
    });
  }

  commitSearch = (query: string): boolean => {
    if (!this.refresh()) return false;
    const state = commitTranscriptSearch(this.doc, this.state, query);
    if (!state) return false;
    this.state = state;
    this.cancelSearch();
    return true;
  };

  cancelSearch = () => {
    if (!this.refresh()) return;
    // Return focus before unmounting the input, so a search's own focusout
    // cannot be mistaken for a pane switch.
    this.searching = false;
    this.root.focus({ preventScroll: true });
    this.render(true, true);
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.unbind?.();
    const selection = this.root.ownerDocument.getSelection();
    if (selectionBelongsTo(this.map.root, selection)) selection.removeAllRanges();
    transcriptVimStatus.clear(this);
  }

  exit(restore: boolean) {
    if (this.disposed) return;
    this.dispose();
    this.onExit(this);
    if (restore) {
      (messageRow(this.root, this.key) ?? this.root).focus({ preventScroll: true });
    }
  }
}

interface TranscriptVimSelectOptions {
  root: RefObject<HTMLDivElement | null>;
  sessionId: string;
  projection: string;
  inScope: boolean;
  layerLive: boolean;
  leaderArmed: boolean;
  cursorKey: () => string | null;
  acquire: (key: string) => void;
}

function canEnter(options: TranscriptVimSelectOptions) {
  return (
    options.layerLive &&
    !options.leaderArmed &&
    document.documentElement.dataset.desktopLeader !== "armed" &&
    !exclusiveLayerOpen(options.root.current)
  );
}

/** Active bare strokes are claimed by the root, Ctrl+D/U by the existing
 * central reader navigation dispatch. Ctrl+HJKL and OS/browser chords still
 * reach their real owners; they can take focus out of the mode. */
function handleActiveKey(
  event: React.KeyboardEvent<HTMLDivElement>,
  session: TranscriptVimSession,
): boolean {
  if (inSearch(event.target)) return false; // native search input owns text
  const native = event.nativeEvent;
  const key = transcriptVimMotionKey(native, session.pending);
  if (!key || isBrowserChord(native, { normal: true })) return false;
  // Desktop's native fullscreen guard pre-cancels Escape, but does not
  // consume it. The innermost reader mode must still unwind.
  if (event.defaultPrevented && key !== "Escape") return false;
  event.preventDefault();
  event.stopPropagation();
  session.press(key, event.repeat);
  return true;
}

export function useTranscriptVimSelect(options: TranscriptVimSelectOptions) {
  const live = useRef(options);
  live.current = options;
  const sessionRef = useRef<TranscriptVimSession | null>(null);
  const [active, setActive] = useState<TranscriptVimSession | null>(null);
  const deferredEntry = useRef(0);
  const exit = useCallback(() => sessionRef.current?.exit(false), []);
  const enterNow = useCallback((requestedRow?: HTMLElement): boolean => {
    const options = live.current;
    const root = options.root.current;
    if (!root || !options.inScope || !canEnter(options)) return false;
    const selection = root.ownerDocument.getSelection();
    const target = transcriptVimTarget(root, options.cursorKey(), selection, requestedRow);
    if (!target) return false;
    const map = new TranscriptTextMap(target.body);
    if (!map.text.trim()) return false;
    sessionRef.current?.exit(false);
    const session = new TranscriptVimSession({
      root,
      sessionId: options.sessionId,
      projection: options.projection,
      key: target.key,
      map,
      selection,
      onExit: (owner) => {
        if (sessionRef.current !== owner) return;
        sessionRef.current = null;
        setActive(null);
      },
    });
    clearDesktopCount();
    clearSpatialSurfaceG();
    options.acquire(target.key);
    root.focus({ preventScroll: true });
    sessionRef.current = session;
    setActive(session);
    session.bind();
    return true;
  }, []);
  const enter = useCallback(
    (requestedRow?: HTMLElement) => {
      const options = live.current;
      const root = options.root.current;
      // ContextDock is a portal. Its action can explicitly acquire an
      // unfocused tile (the root focus event selects that stage slot).
      if (requestedRow && root?.contains(requestedRow) && !options.inScope && canEnter(options)) {
        cancelAnimationFrame(deferredEntry.current);
        root.focus({ preventScroll: true });
        deferredEntry.current = requestAnimationFrame(() => {
          if (
            live.current.sessionId === options.sessionId &&
            live.current.projection === options.projection
          )
            enterNow(requestedRow);
        });
        return true;
      }
      return enterNow(requestedRow);
    },
    [enterNow],
  );

  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (
      session &&
      (!options.inScope ||
        !options.layerLive ||
        options.leaderArmed ||
        options.sessionId !== session.sessionId ||
        options.projection !== session.projection ||
        options.cursorKey() !== session.key)
    )
      exit();
  });
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(deferredEntry.current);
      sessionRef.current?.dispose();
      sessionRef.current = null;
    },
    [],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): boolean => {
    if (!options.inScope) return false;
    const session = sessionRef.current;
    if (session) return canEnter(options) && handleActiveKey(event, session);
    if (
      !transcriptVimEntryKey(event.nativeEvent) ||
      event.defaultPrevented ||
      !canEnter(options) ||
      inOwnKeysRegion(event.target, options.root.current) ||
      isKeyOwnedElsewhere(event.nativeEvent, {
        owner: options.root.current,
        appLevelKey: "v",
        yieldChordsInText: true,
      })
    )
      return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) enter();
    return true;
  };
  const handleNavigation = (action: string | undefined): boolean => {
    const session = sessionRef.current;
    if (!session || !action) return false;
    if (action === "half-page-down" || action === "half-page-up") {
      session.press(action.endsWith("down") ? "Ctrl+d" : "Ctrl+u");
      return true;
    }
    // Ctrl+F/B remain local while this read-only mode owns the reader.
    if (action === "page-down" || action === "page-up") return true;
    return false;
  };
  return { active, enter, exit, onKeyDown, handleNavigation };
}
