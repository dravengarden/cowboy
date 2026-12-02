import { markdownLanguage } from "@codemirror/lang-markdown";
import type { MarkdownParser } from "@lezer/markdown";
import { Highlight } from "../composerHighlight";
import {
  clamp,
  codeBlockLineFlags,
  type DocLine,
  DocLines,
  type EditorTextSelection,
  type InlineFormat,
  makeEdit,
  type MarkdownEdit,
  matchListPrefix,
  type TextChange,
  type TextRange,
} from "./markdownEditingTypes";

interface InlineFormatSpec {
  marker: string;
  altMarker?: string;
  /** lezer node for the formatted span and its delimiter child; absent → text scan. */
  node?: string;
  mark?: string;
}

/** Obsidian `kp`. */
const INLINE_FORMATS: Record<InlineFormat, InlineFormatSpec> = {
  bold: { marker: "**", altMarker: "__", node: "StrongEmphasis", mark: "EmphasisMark" },
  italic: { marker: "*", altMarker: "_", node: "Emphasis", mark: "EmphasisMark" },
  code: { marker: "`", node: "InlineCode", mark: "CodeMark" },
  highlight: { marker: "==", node: "Highlight", mark: "HighlightMark" },
  strikethrough: { marker: "~~", node: "Strikethrough", mark: "StrikethroughMark" },
  math: { marker: "$" },
  comment: { marker: "%%" },
};

/** Inline delimiter nodes that Obsidian's CM5 mode styles as `formatting`. */
const FORMATTING_NODES = new Set([
  "EmphasisMark",
  "CodeMark",
  "StrikethroughMark",
  "HighlightMark",
  "LinkMark",
]);

let configuredParser: MarkdownParser | null = null;

function markdownParser(): MarkdownParser {
  configuredParser ??= (markdownLanguage.parser as MarkdownParser).configure([Highlight]);
  return configuredParser;
}

/** Everything toggleInlineFormat needs to know about one format in a document. */
interface FormatModel {
  /** Ranges of the format's spans (delimiters included). */
  spans: TextRange[];
  /** The format's own delimiter ranges. */
  marks: TextRange[];
  /** 1 where the character is any inline delimiter ("formatting" token). */
  formatting: Uint8Array;
  /** 1 where the character lies inside a span of the format. */
  inside: Uint8Array;
}

function buildFormatModel(doc: string, lines: DocLines, spec: InlineFormatSpec): FormatModel {
  const spans: TextRange[] = [];
  const marks: TextRange[] = [];
  const formatting = new Uint8Array(doc.length);
  const inside = new Uint8Array(doc.length);
  if (spec.node) {
    const tree = markdownParser().parse(doc);
    tree.iterate({
      enter(ref) {
        if (FORMATTING_NODES.has(ref.name)) formatting.fill(1, ref.from, ref.to);
        if (ref.name !== spec.node) return;
        spans.push({ from: ref.from, to: ref.to });
        for (let child = ref.node.firstChild; child; child = child.nextSibling) {
          if (child.name === spec.mark) marks.push({ from: child.from, to: child.to });
        }
      },
    });
  } else {
    for (const line of lines.lines) scanMarkerPairs(line, spec.marker, spans, marks);
    for (const mark of marks) formatting.fill(1, mark.from, mark.to);
  }
  for (const span of spans) inside.fill(1, span.from, span.to);
  marks.sort((a, b) => a.from - b.from);
  return { spans, marks, formatting, inside };
}

/**
 * Text fallback for `$` math and `%%` comments, which have no lezer nodes:
 * unescaped markers on one line pair up in order (nearest unmatched markers).
 * A `$$` run is display math and never an inline math delimiter.
 */
function scanMarkerPairs(
  line: DocLine,
  marker: string,
  spans: TextRange[],
  marks: TextRange[],
): void {
  const found: number[] = [];
  const text = line.text;
  for (let i = 0; i < text.length; ) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text.startsWith(marker, i)) {
      if (marker === "$" && text[i + 1] === "$") {
        while (text[i] === "$") i++;
        continue;
      }
      found.push(line.from + i);
      i += marker.length;
      continue;
    }
    i++;
  }
  for (let i = 0; i + 1 < found.length; i += 2) {
    const open = found[i] ?? 0;
    const close = found[i + 1] ?? 0;
    spans.push({ from: open, to: close + marker.length });
    marks.push(
      { from: open, to: open + marker.length },
      { from: close, to: close + marker.length },
    );
  }
}

const WHITESPACE = /\s/;

/** Obsidian `Cp`: trims whitespace from both ends of a range. */
function trimRange(doc: string, range: TextRange): TextRange {
  let from = range.from;
  let to = range.to;
  while (from < to && WHITESPACE.test(doc.charAt(from))) from++;
  while (to > from && WHITESPACE.test(doc.charAt(to - 1))) to--;
  return { from, to };
}

const HEADING_MARKER = /^#{1,6}(?:[ \t]+|$)/;

/**
 * Obsidian `xp`: the trimmed line content after its quote, list, task and
 * heading prefix.
 */
function lineContentRange(doc: string, line: DocLine): TextRange {
  const prefix = matchListPrefix(line.text);
  let start = prefix.whole.length;
  if (!prefix.marker) start += HEADING_MARKER.exec(line.text.substring(start))?.[0].length ?? 0;
  return trimRange(doc, { from: line.from + Math.min(start, line.text.length), to: line.to });
}

const WORD_CHAR = /[\p{Alphabetic}\p{Number}_]/u;

/** CodeMirror `EditorState.wordAt` with its default Unicode word categorizer. */
function wordAt(doc: string, line: DocLine, pos: number): TextRange | null {
  let start = pos;
  let end = pos;
  while (start > line.from) {
    const code = doc.codePointAt(start - 1) ?? 0;
    const width = start - 2 >= line.from && code >= 0xdc00 && code <= 0xdfff ? 2 : 1;
    if (!WORD_CHAR.test(doc.slice(start - width, start))) break;
    start -= width;
  }
  while (end < line.to) {
    const width = (doc.codePointAt(end) ?? 0) > 0xffff ? 2 : 1;
    if (!WORD_CHAR.test(doc.slice(end, end + width))) break;
    end += width;
  }
  return start === end ? null : { from: start, to: end };
}

/**
 * Obsidian `Mp` for one format: every non-delimiter character of the selection
 * (per line, limited to the line content, code-block lines skipped unless the
 * selection lies within that line) must be inside the format, and at least one
 * such character must exist. A caret probes the character before it (or the
 * one after it at a line start), like Obsidian's `moveTo(pos, -1)` token probe.
 */
function isFormatActive(
  doc: string,
  lines: DocLines,
  codeLines: readonly boolean[],
  model: FormatModel,
  range: TextRange,
): boolean {
  const firstLine = lines.lineAt(range.from);
  const lastLine = lines.lineAt(range.to);
  const multiLine = lastLine.index !== firstLine.index;
  let sawText = false;
  for (let index = firstLine.index; index <= lastLine.index; index++) {
    const line = lines.line(index);
    const withinLine = range.from >= line.from && range.to <= line.to;
    if (!withinLine && codeLines[index]) continue;
    const content = lineContentRange(doc, line);
    if (multiLine && content.from === content.to) continue;
    const start = Math.max(content.from, range.from);
    const end = Math.min(content.to, range.to);
    if (start < end) {
      for (let pos = start; pos < end; pos++) {
        if (model.formatting[pos]) continue;
        if (!model.inside[pos]) return false;
        sawText = true;
      }
      continue;
    }
    let probe = start > line.from ? start - 1 : start;
    // Local deviation: a caret right after an opening delimiter (`**|bold**`)
    // probes the text it precedes, so the toggle removes the span instead of
    // re-wrapping the same word.
    if (probe < line.to && model.formatting[probe] && start < line.to && !model.formatting[start]) {
      probe = start;
    }
    if (probe >= line.to) return false;
    if (model.formatting[probe]) continue;
    if (!model.inside[probe]) return false;
    sawText = true;
  }
  return sawText;
}

/** Obsidian `Dp`: the marker (or alt marker) text directly after/before `pos`. */
function markerAt(
  doc: string,
  pos: number,
  spec: InlineFormatSpec,
  direction: 1 | -1 = 1,
): TextRange | null {
  for (const marker of spec.altMarker ? [spec.marker, spec.altMarker] : [spec.marker]) {
    const from = direction === -1 ? pos - marker.length : pos;
    const to = direction === -1 ? pos : pos + marker.length;
    if (from >= 0 && doc.slice(from, to) === marker) return { from, to };
  }
  return null;
}

/**
 * Obsidian `Tp`: deletions for every delimiter of the format touching `range`
 * (inclusive at both ends, like lezer's `iterate({from, to})`). Only the marker
 * width is removed, so a ``` `` ``` code delimiter loses one backtick.
 */
function removeFormatMarks(
  doc: string,
  model: FormatModel,
  range: TextRange,
  spec: InlineFormatSpec,
): TextChange[] {
  const changes: TextChange[] = [];
  for (const mark of model.marks) {
    if (mark.from > range.to || mark.to < range.from) continue;
    const marker = markerAt(doc, mark.from, spec);
    if (marker) changes.push({ ...marker, insert: "" });
  }
  return changes;
}

/**
 * Obsidian `Ap`: widens the trimmed selection to the outermost spans of the
 * format that contain its start and end.
 */
function enclosingFormatExtent(model: FormatModel, range: TextRange): TextRange {
  let from = range.from;
  let to = range.to;
  for (const span of model.spans) {
    if (span.from <= range.from && range.from < span.to) from = Math.min(from, span.from);
    if (span.from < range.to && range.to <= span.to) to = Math.max(to, span.to);
  }
  return { from, to };
}

/**
 * Obsidian's selection projection inside `toggleMarkdownFormatting`: shifts
 * `from` by changes ending at or before it and `to` by changes ending before
 * it (deletions ending at it included), then adds `offset`. The original
 * selection direction is preserved.
 */
function projectFormatSelection(
  sel: EditorTextSelection,
  from: number,
  to: number,
  changes: readonly TextChange[],
  offset = 0,
): EditorTextSelection {
  let fromShift = 0;
  let toShift = 0;
  for (const change of changes) {
    const delta = change.insert.length - (change.to - change.from);
    if (change.to <= from) fromShift += delta;
    if ((delta < 0 && change.to <= to) || change.to < to) toShift += delta;
  }
  const start = from + fromShift + offset;
  const end = from === to ? start : to + toShift + offset;
  return sel.head >= sel.anchor ? { anchor: start, head: end } : { anchor: end, head: start };
}

/**
 * Obsidian `toggleMarkdownFormatting` for a single selection range.
 *
 * - Active with a caret directly before the closing marker: step over it.
 * - Active otherwise: remove every delimiter of the enclosing span(s).
 * - Inactive: wrap the word at the caret (or an empty pair), or wrap each
 *   selected line's content separately, dropping inner delimiters of the same
 *   format first.
 */
export function toggleInlineFormat(
  doc: string,
  sel: EditorTextSelection,
  format: InlineFormat,
): MarkdownEdit | null {
  const spec = INLINE_FORMATS[format];
  const lines = new DocLines(doc);
  const codeLines = codeBlockLineFlags(lines);
  const model = buildFormatModel(doc, lines, spec);
  const range = { from: Math.min(sel.anchor, sel.head), to: Math.max(sel.anchor, sel.head) };
  const empty = range.from === range.to;
  const trimmed = trimRange(doc, range);
  const changes: TextChange[] = [];

  if (isFormatActive(doc, lines, codeLines, model, range)) {
    if (empty) {
      const closing = markerAt(doc, trimmed.from, spec);
      if (closing) {
        const width = closing.to - closing.from;
        return makeEdit([], projectFormatSelection(sel, trimmed.from, trimmed.from, [], width));
      }
    }
    const extent = enclosingFormatExtent(model, trimmed);
    changes.push(...removeFormatMarks(doc, model, extent, spec));
    const selection = projectFormatSelection(
      sel,
      trimmed.from,
      Math.min(trimmed.to, extent.to),
      changes,
    );
    return makeEdit(changes, selection);
  }

  let start = trimmed.from;
  let end = trimmed.to;
  if (empty) {
    const word = wordAt(doc, lines.lineAt(start), start);
    if (word) {
      start = word.from;
      end = word.to;
    }
  }
  const firstLine = lines.lineAt(range.from).index;
  const lastLine = lines.lineAt(range.to).index;
  for (let index = firstLine; index <= lastLine; index++) {
    const line = lines.line(index);
    const withinLine = range.from >= line.from && range.to <= line.to;
    if (!withinLine && codeLines[index]) continue;
    let wrapFrom = start;
    let wrapTo = end;
    if (!empty) {
      const content = lineContentRange(doc, line);
      wrapFrom = clamp(content.from, start, end);
      wrapTo = clamp(content.to, start, end);
    }
    if (empty || wrapFrom !== wrapTo) {
      // Local deviation: wrapping strips only delimiters INSIDE the new span.
      // Obsidian's inclusive lookup also deletes a neighbouring span's closer
      // that merely touches it (`**bar**<foo>` → `**bar**foo**`, and
      // `**foo**|` → `**foo**|**`), leaving unbalanced markup.
      const inner = model.marks.filter((mark) => mark.from >= wrapFrom && mark.to <= wrapTo);
      changes.push(
        ...removeFormatMarks(doc, { ...model, marks: inner }, { from: wrapFrom, to: wrapTo }, spec),
      );
      changes.push(
        { from: wrapFrom, to: wrapFrom, insert: spec.marker },
        { from: wrapTo, to: wrapTo, insert: spec.marker },
      );
    }
  }
  const selection = empty
    ? projectFormatSelection(
        sel,
        range.from,
        range.from,
        changes,
        start === end ? -spec.marker.length : 0,
      )
    : projectFormatSelection(sel, start, end, changes);
  return makeEdit(changes, selection);
}
