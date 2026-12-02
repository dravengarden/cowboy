// Shared types, document line index, and low-level edit primitives for markdown editing.

export interface EditorTextSelection {
  anchor: number;
  head: number;
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** changes: sorted, non-overlapping, in ORIGINAL doc coordinates (like a CM6 ChangeSpec array). selection: in RESULTING doc coordinates. */
export interface MarkdownEdit {
  changes: TextChange[];
  selection: EditorTextSelection;
}

export type InlineFormat =
  | "bold"
  | "italic"
  | "code"
  | "highlight"
  | "strikethrough"
  | "math"
  | "comment";

export interface TextRange {
  from: number;
  to: number;
}

// ---------------------------------------------------------------------------
// Document helpers
// ---------------------------------------------------------------------------

export interface DocLine {
  /** 0-based line index. */
  index: number;
  from: number;
  to: number;
  text: string;
}

export class DocLines {
  readonly lines: DocLine[] = [];

  constructor(readonly doc: string) {
    let from = 0;
    for (const text of doc.split("\n")) {
      this.lines.push({ index: this.lines.length, from, to: from + text.length, text });
      from += text.length + 1;
    }
  }

  get count(): number {
    return this.lines.length;
  }

  line(index: number): DocLine {
    const line = this.lines[index];
    if (!line) throw new RangeError(`Line ${index} out of range`);
    return line;
  }

  lineAt(pos: number): DocLine {
    const clamped = Math.max(0, Math.min(pos, this.doc.length));
    let low = 0;
    let high = this.lines.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.line(mid).from <= clamped) low = mid;
      else high = mid - 1;
    }
    return this.line(low);
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Applies a `MarkdownEdit`'s changes (original coordinates) to `doc`. */
export function applyMarkdownEdit(doc: string, edit: MarkdownEdit): string {
  let result = "";
  let pos = 0;
  for (const change of edit.changes) {
    if (change.from > pos) result += doc.slice(pos, change.from);
    result += change.insert;
    pos = Math.max(pos, change.to);
  }
  return result + doc.slice(pos);
}

/**
 * Sorts changes (stable by `from`) and merges overlapping ones, mirroring how
 * CodeMirror's `ChangeSet.of` composes an unsorted ChangeSpec array: text
 * inserted by a later spec lands after text inserted by an earlier spec at the
 * same position. No-op changes are dropped.
 */
export function normalizeChanges(changes: readonly TextChange[]): TextChange[] {
  const sorted = changes
    .map((change, order) => ({ change, order }))
    .filter(({ change }) => change.from !== change.to || change.insert !== "")
    .sort((a, b) => a.change.from - b.change.from || a.order - b.order)
    .map(({ change }) => ({ ...change }));
  const merged: TextChange[] = [];
  for (const change of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && (change.from < previous.to || change.from === previous.from)) {
      previous.to = Math.max(previous.to, change.to);
      previous.insert += change.insert;
    } else {
      merged.push(change);
    }
  }
  return merged;
}

/**
 * Maps a position through sorted, non-overlapping changes exactly like
 * CodeMirror's `ChangeDesc.mapPos(pos, assoc)`:
 * - a pure insertion AT `pos` keeps the position before the inserted text for
 *   `assoc < 0` and pushes it past the text for `assoc > 0`;
 * - a position at the start of a replaced range stays at the replacement start;
 * - a position strictly inside a replaced range goes to the replacement start
 *   (`assoc < 0`) or end (`assoc > 0`);
 * - a position at the end of a replaced range lands after the replacement.
 */
export function mapPos(changes: readonly TextChange[], pos: number, assoc: -1 | 1): number {
  let delta = 0;
  for (const change of changes) {
    if (change.from > pos) break;
    const length = change.to - change.from;
    const inserted = change.insert.length;
    if (change.from === pos) {
      if (length > 0 || assoc < 0) return pos + delta;
      delta += inserted;
      continue;
    }
    if (change.to > pos) return change.from + delta + (assoc < 0 ? 0 : inserted);
    delta += inserted - length;
  }
  return pos + delta;
}

/**
 * CodeMirror's default selection mapping for a transaction without an explicit
 * selection (`SelectionRange.map(changes)`): a caret maps with assoc -1, a
 * range maps its start with assoc +1 and its end with assoc -1.
 */
export function mapSelectionDefault(
  changes: readonly TextChange[],
  sel: EditorTextSelection,
): EditorTextSelection {
  if (sel.anchor === sel.head) {
    const pos = mapPos(changes, sel.head, -1);
    return { anchor: pos, head: pos };
  }
  const forward = sel.head >= sel.anchor;
  const from = mapPos(changes, Math.min(sel.anchor, sel.head), 1);
  const to = Math.max(from, mapPos(changes, Math.max(sel.anchor, sel.head), -1));
  return forward ? { anchor: from, head: to } : { anchor: to, head: from };
}

export function makeEdit(
  changes: readonly TextChange[],
  selection: EditorTextSelection,
): MarkdownEdit {
  return { changes: normalizeChanges(changes), selection };
}

// ---------------------------------------------------------------------------
// Line prefix grammar (Obsidian `gI` / `yI` / `zP`)
// ---------------------------------------------------------------------------

/** Quote/indent prefix, then an optional list marker with an optional task box. */
export const LIST_PREFIX = /^([>\s]*)(([*+-] |(\d+)([.)] ))(?:\[(.)\] )?)?/;
/** Quote/indent prefix, an optional ATX heading marker, then the text. */
export const HEADING_PREFIX = /^([>\s]*)(#{1,6} )?(.*)/;
const BLOCKQUOTE_PREFIX = /^\s{0,3}>(\s*)/;

export interface ListPrefix {
  /** Whole matched prefix (group 0); may be empty. */
  whole: string;
  /** Leading quote/whitespace run (group 1). */
  lead: string;
  /** Marker including any task box (group 2), "" when absent. */
  marker: string;
  /** Bullet or number marker with its delimiter and space (group 3). */
  bullet: string;
  /** Ordered-list number digits (group 4). */
  number: string;
  /** Ordered-list delimiter plus space (group 5). */
  delimiter: string;
  /** Task box character (group 6), "" when absent. */
  box: string;
}

export function matchListPrefix(text: string): ListPrefix {
  const match = LIST_PREFIX.exec(text);
  return {
    whole: match?.[0] ?? "",
    lead: match?.[1] ?? "",
    marker: match?.[2] ?? "",
    bullet: match?.[3] ?? "",
    number: match?.[4] ?? "",
    delimiter: match?.[5] ?? "",
    box: match?.[6] ?? "",
  };
}

/** Obsidian `qP`: length of the blockquote prefix to remove, 0 when not quoted. */
export function blockquotePrefixLength(text: string): number {
  const match = BLOCKQUOTE_PREFIX.exec(text);
  if (!match) return 0;
  const spacing = match[1] ?? "";
  const throughMarker = match[0].length - spacing.length;
  let rest = spacing;
  while (rest.startsWith("    ")) rest = rest.substring(4);
  return rest.startsWith(" ") ? throughMarker + 1 : throughMarker;
}

// ---------------------------------------------------------------------------
// Fenced code blocks (stand-in for Obsidian's `HyperMD-codeblock` line class)
// ---------------------------------------------------------------------------

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** Marks every line that belongs to a fenced code block, fence lines included. */
export function codeBlockLineFlags(lines: DocLines): boolean[] {
  const flags: boolean[] = [];
  let fence: { char: string; length: number } | null = null;
  for (const line of lines.lines) {
    if (fence) {
      flags.push(true);
      const close = FENCE_CLOSE.exec(line.text);
      const run = close?.[1];
      if (run && run[0] === fence.char && run.length >= fence.length) fence = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line.text);
    const run = open?.[1];
    const info = open?.[2] ?? "";
    if (run && !(run[0] === "`" && info.includes("`"))) {
      fence = { char: run[0] ?? "`", length: run.length };
      flags.push(true);
    } else {
      flags.push(false);
    }
  }
  return flags;
}
