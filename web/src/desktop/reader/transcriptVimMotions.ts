import type { TextInterval } from "./transcriptTextMap";

export type TranscriptVimMode = "caret" | "visual" | "visual-line";
type FindKey = "f" | "F" | "t" | "T";
type PendingKey = FindKey | "g" | "i" | "a";

interface FindCommand {
  key: FindKey;
  character: string;
}

export interface TranscriptVimState {
  readonly mode: TranscriptVimMode;
  readonly head: number;
  /** Inclusive grapheme offsets, even for a backwards selection. */
  readonly anchor: number;
  readonly count: number;
  readonly pending: PendingKey | null;
  readonly desiredX: number | null;
  readonly desiredColumn: number | null;
  readonly find: FindCommand | null;
  readonly search: string;
}

export interface MotionRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TranscriptMotionGeometry {
  charRect(offset: number): MotionRect | null;
  pageHeight: number;
}

let graphemes: Intl.Segmenter | undefined;
let words: Intl.Segmenter | undefined;

function firstAfter(length: number, valueAt: (index: number) => number, value: number): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (valueAt(mid) > value) high = mid;
    else low = mid + 1;
  }
  return low;
}

const WORD = /[\p{L}\p{M}\p{N}_]/u;
const DICTIONARY_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const SPACE = /^\s+$/u;

function wordIntervals(text: string, offsets: readonly number[], big: boolean): TextInterval[] {
  const result: TextInterval[] = [];
  let previousClass = "";
  let dictionary = false;
  let segmentIndex = 0;
  const segments = big
    ? [{ index: 0, segment: text }]
    : (words ??= new Intl.Segmenter(undefined, { granularity: "word" })).segment(text);
  for (const { index, segment } of segments) {
    const segmented = !big && DICTIONARY_SCRIPT.test(segment);
    const boundary = dictionary || segmented;
    let first = true;
    while (segmentIndex + 1 < offsets.length && offsets[segmentIndex]! < index + segment.length) {
      const from = offsets[segmentIndex++]!;
      const to = offsets[segmentIndex]!;
      const character = text.slice(from, to);
      const cls = SPACE.test(character) ? "" : big || WORD.test(character) ? "word" : "punct";
      const previous = result.at(-1);
      if (cls) {
        if (
          cls === previousClass &&
          previous?.to === from &&
          !(cls === "word" && first && boundary)
        )
          previous.to = to;
        else result.push({ from, to });
      }
      previousClass = cls;
      first = false;
    }
    dictionary = segmented;
  }
  return result;
}

function paragraphs(text: string): TextInterval[] {
  const blocks: TextInterval[] = [];
  let from = 0;
  for (const match of text.matchAll(/\n[ \t]*\n+/g)) {
    if (match.index > from) blocks.push({ from, to: match.index });
    from = match.index + match[0].length;
  }
  if (from < text.length) blocks.push({ from, to: text.length });
  return blocks;
}

/** Immutable lookup tables built once for the active message. Motion calls
 * are pure and can use injected DOM geometry or just the logical text. */
export class TranscriptVimText {
  readonly offsets: readonly number[];
  readonly lines: readonly number[];
  readonly blocks: readonly TextInterval[];
  readonly smallWords: readonly TextInterval[];
  readonly bigWords: readonly TextInterval[];

  constructor(
    readonly text: string,
    blocks: readonly TextInterval[] = paragraphs(text),
  ) {
    const segmenter = (graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" }));
    this.offsets = [...Array.from(segmenter.segment(text), (part) => part.index), text.length];
    this.lines = [0, ...Array.from(text.matchAll(/\n/g), (part) => part.index + 1)];
    this.blocks = blocks;
    this.smallWords = wordIntervals(text, this.offsets, false);
    this.bigWords = wordIntervals(text, this.offsets, true);
  }

  index(offset: number): number {
    return Math.max(0, firstAfter(this.offsets.length, (i) => this.offsets[i]!, offset) - 1);
  }

  head(offset: number): number {
    return this.offsets[Math.min(this.index(offset), Math.max(0, this.offsets.length - 2))] ?? 0;
  }

  next(offset: number): number {
    return this.offsets[Math.min(this.offsets.length - 1, this.index(offset) + 1)]!;
  }

  previous(offset: number): number {
    const index = this.index(offset);
    return this.offsets[Math.max(0, index - (this.offsets[index] === offset ? 1 : 0))]!;
  }

  lastIn(range: TextInterval): number {
    return range.to > range.from ? this.previous(range.to) : this.head(range.from);
  }

  lineAt(offset: number): TextInterval {
    const index = Math.max(0, firstAfter(this.lines.length, (i) => this.lines[i]!, offset) - 1);
    return {
      from: this.lines[index]!,
      to: index + 1 < this.lines.length ? this.lines[index + 1]! - 1 : this.text.length,
    };
  }

  last(): number {
    // A trailing LF is a line terminator, not a glyph beyond the message.
    const head = this.head(this.text.length);
    return this.lastIn(this.lineAt(head));
  }
}

export function initialTranscriptVimState(
  doc: TranscriptVimText,
  head = 0,
  selection?: { anchor: number; focus: number },
): TranscriptVimState {
  const cursor = doc.head(head);
  const base: TranscriptVimState = {
    mode: "caret",
    head: cursor,
    anchor: cursor,
    count: 0,
    pending: null,
    desiredX: null,
    desiredColumn: null,
    find: null,
    search: "",
  };
  if (!selection || selection.anchor === selection.focus) return base;
  // Browser endpoints are exclusive on the later end, Vim's are inclusive.
  const forward = selection.anchor < selection.focus;
  return {
    ...base,
    mode: "visual",
    anchor: forward ? doc.head(selection.anchor) : doc.previous(selection.anchor),
    head: forward ? doc.previous(selection.focus) : doc.head(selection.focus),
  };
}

function sameVisualLine(a: MotionRect, b: MotionRect): boolean {
  const aMid = (a.top + a.bottom) / 2;
  const bMid = (b.top + b.bottom) / 2;
  // Inline code and prose can have different heights/baselines.
  return aMid >= b.top && aMid < b.bottom && bMid >= a.top && bMid < a.bottom;
}

function hasCells(doc: TranscriptVimText, line: TextInterval): boolean {
  return doc.text.slice(line.from, line.to).includes("\t");
}

/** A half-open, contiguous run on one painted row. Geometry is optional:
 * detached/recycled nodes and a non-layout test environment use LF lines. */
export function transcriptVisualLine(
  doc: TranscriptVimText,
  head: number,
  geometry?: TranscriptMotionGeometry,
): TextInterval {
  const logical = doc.lineAt(head);
  if (!geometry || logical.to === logical.from) return logical;
  const start = doc.index(logical.from);
  const end = doc.index(logical.to);
  const at = Math.min(end - 1, doc.index(head));
  const rect = geometry.charRect(doc.offsets[at]!);
  if (!rect) return logical;
  const onRow = (i: number) => {
    const other = geometry.charRect(doc.offsets[i]!);
    return other !== null && sameVisualLine(rect, other);
  };
  // Most visual rows are short. For a long unwrapped pre line, the two
  // endpoints suffice; use binary search for the edges of a wrapped row.
  // Tab-separated cells can restart Y within a logical line: walk the
  // contiguous row there instead of assuming monotonic layout.
  if (hasCells(doc, logical)) {
    let left = at;
    let right = at + 1;
    while (left > start && onRow(left - 1)) left--;
    while (right < end && onRow(right)) right++;
    return { from: doc.offsets[left]!, to: doc.offsets[right]! };
  }
  let low = start;
  let high = at;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (onRow(mid)) high = mid;
    else low = mid + 1;
  }
  const from = doc.offsets[low]!;
  low = at + 1;
  high = end;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (onRow(mid)) low = mid + 1;
    else high = mid;
  }
  return { from, to: doc.offsets[low]! };
}

/** Wrapped table cells are ordered by cell in the DOM, not by painted Y.
 * Find a physical row within that logical table row (or its outer edge
 * when entering from the adjacent paragraph). */
function cellVisualRow(
  doc: TranscriptVimText,
  logical: TextInterval,
  delta: -1 | 1,
  geometry: TranscriptMotionGeometry,
  origin?: MotionRect,
): TextInterval | null {
  let best: number | null = null;
  let rank = Infinity;
  const originY = origin ? (origin.top + origin.bottom) / 2 : 0;
  for (let i = doc.index(logical.from); i < doc.index(logical.to); i++) {
    const offset = doc.offsets[i]!;
    const rect = geometry.charRect(offset);
    if (!rect) continue;
    const y = (rect.top + rect.bottom) / 2;
    const distance = delta * (y - originY);
    if (origin && (sameVisualLine(origin, rect) || distance <= 0)) continue;
    if (distance < rank) {
      rank = distance;
      best = offset;
    }
  }
  return best === null ? null : transcriptVisualLine(doc, best, geometry);
}

function adjacentLine(
  doc: TranscriptVimText,
  line: TextInterval,
  delta: -1 | 1,
  geometry?: TranscriptMotionGeometry,
): TextInterval | null {
  const logical = doc.lineAt(line.from);
  if (geometry && hasCells(doc, logical)) {
    const rect = geometry.charRect(line.from);
    if (rect) {
      const next = cellVisualRow(doc, logical, delta, geometry, rect);
      if (next) return next;
      // The next cell in DOM order may restart at the top of the same row.
      line = logical;
    }
  }
  let offset: number;
  if (delta > 0) {
    offset = line.to + (doc.text[line.to] === "\n" ? 1 : 0);
    if (offset >= doc.text.length) return null;
  } else {
    if (line.from === 0) return null;
    offset = doc.previous(line.from);
  }
  const nextLogical = doc.lineAt(offset);
  if (geometry && nextLogical.from !== logical.from && hasCells(doc, nextLogical)) {
    const edge = cellVisualRow(doc, nextLogical, delta, geometry);
    if (edge) return edge;
  }
  return transcriptVisualLine(doc, offset, geometry);
}

function closestColumn(
  doc: TranscriptVimText,
  line: TextInterval,
  x: number | null,
  column: number,
  geometry?: TranscriptMotionGeometry,
): number {
  const first = doc.index(line.from);
  const last = doc.index(doc.lastIn(line));
  const fallback = doc.offsets[Math.min(last, first + column)]!;
  if (x === null || !geometry) return fallback;
  const logical = doc.lineAt(line.from);
  const cells = hasCells(doc, logical);
  const reference = cells ? geometry.charRect(line.from) : null;
  let low = reference ? doc.index(logical.from) : first;
  let high = reference ? doc.index(doc.lastIn(logical)) : last;
  let best = fallback;
  let distance = Infinity;
  const consider = (i: number) => {
    const offset = doc.offsets[i]!;
    const rect = geometry.charRect(offset);
    if (!rect || (reference && !sameVisualLine(reference, rect))) return;
    const gap = Math.abs(rect.left - x);
    if (gap < distance) {
      distance = gap;
      best = offset;
    }
  };
  // Long unwrapped code often has thousands of graphemes. Ordinary LTR
  // runs admit a column binary search; bidi and cells use measured Xs.
  if (
    !cells &&
    high - low > 128 &&
    !/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(doc.text.slice(line.from, line.to))
  ) {
    const startRect = geometry.charRect(doc.offsets[low]!);
    const endRect = geometry.charRect(doc.offsets[high]!);
    if (startRect && endRect && startRect.left <= endRect.left) {
      while (high - low > 1) {
        const mid = (low + high) >>> 1;
        const rect = geometry.charRect(doc.offsets[mid]!);
        if (!rect) break;
        if (rect.left < x) low = mid;
        else high = mid;
      }
    }
  }
  for (let i = low; i <= high; i++) {
    consider(i);
    if (distance === 0) break;
  }
  return best;
}

function verticalMove(
  doc: TranscriptVimText,
  state: TranscriptVimState,
  delta: -1 | 1,
  count: number,
  geometry?: TranscriptMotionGeometry,
  halfPage = false,
): TranscriptVimState {
  let line = transcriptVisualLine(doc, state.head, geometry);
  const rect = geometry?.charRect(state.head);
  const desiredX = state.desiredX ?? rect?.left ?? null;
  const desiredColumn = state.desiredColumn ?? doc.index(state.head) - doc.index(line.from);
  const distance =
    halfPage && rect && geometry && geometry.pageHeight > 0
      ? (geometry.pageHeight * count) / 2
      : null;
  const steps = halfPage ? count * 10 : count;
  let head = state.head;
  for (let step = 0; step < (distance === null ? steps : doc.offsets.length); step++) {
    const next = adjacentLine(doc, line, delta, geometry);
    if (!next || next.from === line.from) break;
    line = next;
    head = closestColumn(doc, line, desiredX, desiredColumn, geometry);
    if (distance !== null && rect) {
      const target = geometry?.charRect(head);
      if (target && delta * (target.top - rect.top) >= distance) break;
      if (!target && step + 1 >= steps) break;
    }
  }
  return { ...state, head, desiredX, desiredColumn };
}

function wordMove(doc: TranscriptVimText, head: number, key: string, count: number): number {
  const runs = key === key.toUpperCase() ? doc.bigWords : doc.smallWords;
  if (!runs.length) return head;
  switch (key.toLowerCase()) {
    case "w": {
      const next = firstAfter(runs.length, (i) => runs[i]!.from, head) + count - 1;
      return runs[next]?.from ?? doc.last();
    }
    case "b": {
      const prev = firstAfter(runs.length, (i) => runs[i]!.from, head - 1) - count;
      return runs[Math.max(0, prev)]!.from;
    }
    default: {
      const next = firstAfter(runs.length, (i) => doc.lastIn(runs[i]!), head) + count - 1;
      return Math.max(head, doc.lastIn(runs[Math.min(runs.length - 1, next)]!));
    }
  }
}

function blockMove(doc: TranscriptVimText, head: number, delta: -1 | 1, count: number): number {
  const next = firstAfter(
    doc.blocks.length,
    (i) => doc.blocks[i]!.from,
    delta > 0 ? head : head - 1,
  );
  return delta > 0
    ? (doc.blocks[next + count - 1]?.from ?? doc.last())
    : (doc.blocks[next - count]?.from ?? 0);
}

function isFindKey(key: string): key is FindKey {
  return key === "f" || key === "F" || key === "t" || key === "T";
}

function reverseFind(key: FindKey): FindKey {
  return ({ f: "F", F: "f", t: "T", T: "t" } as const)[key];
}

function findCharacter(
  doc: TranscriptVimText,
  head: number,
  command: FindCommand,
  count: number,
  repeat: boolean,
): number {
  const { key, character } = command;
  const line = doc.lineAt(head);
  const forward = key === "f" || key === "t";
  const till = key === "t" || key === "T";
  let at = head;
  if (repeat && till) {
    // ; after tx must not repeatedly stop just before the same x.
    at = forward ? doc.next(at) : doc.previous(at);
  }
  for (let i = 0; i < count; i++) {
    if (!forward && at <= line.from) return head;
    const found = forward
      ? doc.text.indexOf(character, doc.next(at))
      : doc.text.lastIndexOf(character, at - 1);
    if (found < line.from || found >= line.to || found < 0) return head;
    at = doc.head(found);
  }
  return till ? (forward ? doc.previous(at) : doc.next(at)) : at;
}

const OPEN = "([{";
const CLOSE = ")]}";
const QUOTES = "\"'`";

function escaped(text: string, offset: number): boolean {
  let slashes = 0;
  while (offset > 0 && text[--offset] === "\\") slashes++;
  return slashes % 2 === 1;
}

function enclosingPairs(doc: TranscriptVimText, symbol: string, head: number): TextInterval[] {
  const index = OPEN.includes(symbol) ? OPEN.indexOf(symbol) : CLOSE.indexOf(symbol);
  const quote = QUOTES.includes(symbol);
  if (index < 0 && !quote) return [];
  const open = quote ? symbol : OPEN[index]!;
  const close = quote ? symbol : CLOSE[index]!;
  const line = quote ? doc.lineAt(head) : { from: 0, to: doc.text.length };
  const stack: number[] = [];
  const pairs: TextInterval[] = [];
  for (let at = line.from; at < line.to; at++) {
    const char = doc.text[at];
    if ((char !== open && char !== close) || escaped(doc.text, at)) continue;
    if (char === close && stack.length) {
      // A symmetrical quote toggles. For brackets, pop only at a closer.
      if (quote || open !== close) pairs.push({ from: stack.pop()!, to: at + 1 });
    } else if (char === open) stack.push(at);
  }
  return pairs.filter((pair) => pair.from <= head && head < pair.to);
}

function matchingDelimiter(doc: TranscriptVimText, head: number): number {
  const line = doc.lineAt(head);
  let at = head;
  while (at < line.to && !`${OPEN}${CLOSE}${QUOTES}`.includes(doc.text[at]!)) at++;
  if (at >= line.to) return head;
  const pair = enclosingPairs(doc, doc.text[at]!, at)[0];
  if (!pair || (at !== pair.from && at !== pair.to - 1)) return head;
  return at === pair.from ? pair.to - 1 : pair.from;
}

function wordObject(
  doc: TranscriptVimText,
  head: number,
  big: boolean,
  around: boolean,
  count: number,
): TextInterval | null {
  const runs = big ? doc.bigWords : doc.smallWords;
  const next = firstAfter(runs.length, (i) => runs[i]!.to, head);
  const first = runs[next];
  if (!first) return null;
  if (head < first.from && !around) return { from: runs[next - 1]?.to ?? 0, to: first.from };
  const last = runs[Math.min(runs.length - 1, next + count - 1)]!;
  let from = first.from;
  let to = last.to;
  if (around) {
    if (head < first.from) from = runs[next - 1]?.to ?? 0;
    else {
      while (to < doc.text.length && /[ \t]/.test(doc.text[to]!)) to++;
      if (to === last.to) while (from > 0 && /[ \t]/.test(doc.text[from - 1]!)) from--;
    }
  }
  return { from, to };
}

function textObject(
  doc: TranscriptVimText,
  head: number,
  key: string,
  around: boolean,
  count: number,
): TextInterval | null {
  if (key === "w" || key === "W") return wordObject(doc, head, key === "W", around, count);
  if (key === "p") {
    const index = doc.blocks.findIndex((block) => block.to > head);
    const first = doc.blocks[index];
    const end = Math.min(doc.blocks.length - 1, index + count - 1);
    const last = doc.blocks[end];
    if (!first || !last) return null;
    if (!around) return { from: first.from, to: last.to };
    const next = doc.blocks[end + 1];
    return next
      ? { from: first.from, to: next.from }
      : { from: doc.blocks[index - 1]?.to ?? first.from, to: last.to };
  }
  if (key.length !== 1) return null;
  const pair = enclosingPairs(doc, key, head)[count - 1];
  if (!pair) return null;
  return around ? pair : { from: pair.from + 1, to: pair.to - 1 };
}

export interface TranscriptYankRange extends TextInterval {
  linewise: boolean;
  backwards: boolean;
}

/** Character Visual includes both endpoints. Linewise selection uses the
 * painted line(s), including a real separator when one is present. */
export function transcriptYankRange(
  doc: TranscriptVimText,
  state: TranscriptVimState,
  geometry?: TranscriptMotionGeometry,
): TranscriptYankRange {
  const backwards = state.mode !== "caret" && state.head < state.anchor;
  const first = state.mode === "caret" ? state.head : Math.min(state.head, state.anchor);
  const last = state.mode === "caret" ? state.head : Math.max(state.head, state.anchor);
  if (state.mode === "visual") {
    return { from: first, to: doc.next(last), linewise: false, backwards };
  }
  const start = transcriptVisualLine(doc, first, geometry);
  const end = transcriptVisualLine(doc, last, geometry);
  return {
    from: start.from,
    to: end.to + (doc.text[end.to] === "\n" ? 1 : 0),
    linewise: true,
    backwards,
  };
}

export function transcriptYankText(doc: TranscriptVimText, range: TranscriptYankRange): string {
  const text = doc.text.slice(range.from, range.to);
  return range.linewise && !text.endsWith("\n") ? text + "\n" : text;
}

function searchMatch(
  doc: TranscriptVimText,
  head: number,
  query: string,
  backwards: boolean,
): number | null {
  if (!query) return null;
  const at = backwards
    ? head > 0
      ? doc.text.lastIndexOf(query, head - 1)
      : -1
    : doc.text.indexOf(query, doc.next(head));
  const wrapped = at >= 0 ? at : backwards ? doc.text.lastIndexOf(query) : doc.text.indexOf(query);
  return wrapped < 0 ? null : doc.head(wrapped);
}

const cancelPrefix = (state: TranscriptVimState): TranscriptVimState => ({
  ...state,
  count: 0,
  pending: null,
});

function moveHead(state: TranscriptVimState, head: number): TranscriptVimState {
  return { ...state, head, desiredX: null, desiredColumn: null };
}

export function commitTranscriptSearch(
  doc: TranscriptVimText,
  state: TranscriptVimState,
  query: string,
): TranscriptVimState | null {
  const head = searchMatch(doc, state.head, query, false);
  return head === null ? null : moveHead({ ...cancelPrefix(state), search: query }, head);
}

export interface TranscriptVimStep {
  state: TranscriptVimState;
  effect?: "exit" | "search" | "yank";
}

function completePrefix(
  doc: TranscriptVimText,
  state: TranscriptVimState,
  key: string,
): TranscriptVimState {
  const pending = state.pending;
  const count = state.count || 1;
  const base = cancelPrefix(state);
  if (pending === "g")
    return key === "g" ? moveHead(base, doc.head(doc.lines[count - 1] ?? doc.last())) : base;
  if (pending === "i" || pending === "a") {
    const range = textObject(doc, state.head, key, pending === "a", count);
    return range && range.to > range.from
      ? { ...moveHead(base, doc.previous(range.to)), mode: "visual", anchor: doc.head(range.from) }
      : base;
  }
  if (pending && key.length > 0 && Array.from(graphemes!.segment(key)).length === 1) {
    // The controller passes the native printable character for find, even
    // when the physical key name differs under an input layout.
    const command = { key: pending, character: key };
    return moveHead(
      { ...base, find: command },
      findCharacter(doc, state.head, command, count, false),
    );
  }
  return base;
}

function simpleMotion(
  doc: TranscriptVimText,
  state: TranscriptVimState,
  key: string,
  count: number,
  geometry?: TranscriptMotionGeometry,
): number {
  const head = state.head;
  if (key === "h" || key === "ArrowLeft" || key === "l" || key === "ArrowRight") {
    const line = doc.lineAt(head);
    const direction = key === "h" || key === "ArrowLeft" ? -1 : 1;
    const index = doc.index(head) + direction * count;
    return doc.offsets[
      Math.max(doc.index(line.from), Math.min(doc.index(doc.lastIn(line)), index))
    ]!;
  }
  if (key === "0" || key === "^" || key === "$") {
    const line = transcriptVisualLine(doc, head, geometry);
    if (key === "$") return doc.lastIn(line);
    if (key === "0") return line.from;
    let first = line.from;
    while (first < line.to && SPACE.test(doc.text.slice(first, doc.next(first))))
      first = doc.next(first);
    return Math.min(first, doc.lastIn(line));
  }
  if (key === "G")
    return state.count === 0 ? doc.last() : doc.head(doc.lines[count - 1] ?? doc.last());
  if (/^[wbeWBE]$/.test(key)) return wordMove(doc, head, key, count);
  if (key === "{" || key === "}") return blockMove(doc, head, key === "{" ? -1 : 1, count);
  if (key === "%") return matchingDelimiter(doc, head);
  if ((key === ";" || key === ",") && state.find) {
    const command = key === ";" ? state.find : { ...state.find, key: reverseFind(state.find.key) };
    return findCharacter(doc, head, command, count, true);
  }
  if ((key === "n" || key === "N") && state.search) {
    let at = head;
    for (let i = 0; i < count; i++) at = searchMatch(doc, at, state.search, key === "N") ?? at;
    return at;
  }
  return head;
}

/** Read-only modal grammar. Unknown local keys are consumed by the owner,
 * never translated into an edit or a reader-level message command. */
export function stepTranscriptVim(
  doc: TranscriptVimText,
  state: TranscriptVimState,
  key: string,
  geometry?: TranscriptMotionGeometry,
): TranscriptVimStep {
  const base = cancelPrefix(state);
  if (key === "Escape") {
    if (state.pending || state.count) return { state: base };
    return state.mode === "caret"
      ? { state: base, effect: "exit" }
      : { state: { ...base, mode: "caret", anchor: state.head } };
  }
  if (state.pending) return { state: completePrefix(doc, state, key) };
  if (/^[0-9]$/.test(key) && (key !== "0" || state.count !== 0)) {
    return { state: { ...state, count: Math.min(999, state.count * 10 + Number(key)) } };
  }
  if (key === "g" || isFindKey(key) || (state.mode !== "caret" && (key === "i" || key === "a"))) {
    return { state: { ...state, pending: key } };
  }
  if (key === "v" || key === "V") {
    const mode = key === "v" ? "visual" : "visual-line";
    return {
      state: {
        ...base,
        mode: state.mode === mode ? "caret" : mode,
        anchor: state.mode === "caret" || state.mode === mode ? state.head : state.anchor,
      },
    };
  }
  if (key === "q" && state.mode === "caret") return { state: base, effect: "exit" };
  if (key === "/") return { state: base, effect: "search" };
  if (key === "y" || (key === "Enter" && state.mode !== "caret"))
    return { state: base, effect: "yank" };
  if (key === "o" && state.mode !== "caret") {
    return { state: { ...moveHead(base, state.anchor), anchor: state.head } };
  }
  const count = state.count || 1;
  if (["j", "k", "ArrowDown", "ArrowUp", "Ctrl+d", "Ctrl+u"].includes(key)) {
    const down = key === "j" || key === "ArrowDown" || key === "Ctrl+d";
    return {
      state: verticalMove(doc, base, down ? 1 : -1, count, geometry, key.startsWith("Ctrl+")),
    };
  }
  return { state: moveHead(base, simpleMotion(doc, state, key, count, geometry)) };
}
