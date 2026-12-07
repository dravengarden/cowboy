// Engine-neutral markdown editing commands shared by the CodeMirror 6 composer
// and the native iOS <textarea> composer.

import {
  applyMarkdownEdit,
  blockquotePrefixLength,
  clamp,
  codeBlockLineFlags,
  type DocLine,
  DocLines,
  type EditorTextSelection,
  HEADING_PREFIX,
  makeEdit,
  mapPos,
  mapSelectionDefault,
  type MarkdownEdit,
  matchListPrefix,
  normalizeChanges,
  type TextChange,
} from "./markdownEditingTypes";
export {
  applyMarkdownEdit,
  type EditorTextSelection,
  type InlineFormat,
  type MarkdownEdit,
  type TextChange,
} from "./markdownEditingTypes";
export { toggleInlineFormat } from "./markdownInlineFormatting";

// ---------------------------------------------------------------------------
// processLines and the line toggles
// ---------------------------------------------------------------------------

/** A per-line change expressed in line-relative columns, like Obsidian's `{from, to?, text}`. */
interface LineChange {
  fromCh: number;
  toCh?: number;
  text: string;
}

/**
 * Obsidian `processLines`: analyses every line touched by the selection, then
 * builds at most one change per line. With `skipBlankLines` (the default) blank
 * lines of a multi-line selection are neither analysed nor changed.
 *
 * Selection: a collapsed caret at column 0 of the first changed line shifts by
 * that change's length delta (clamped to the line start); otherwise the
 * selection follows CodeMirror's default transaction mapping.
 */
function processLines<T>(
  doc: string,
  sel: EditorTextSelection,
  analyze: (text: string) => T,
  build: (text: string, analysis: T | null) => LineChange | null | undefined,
  skipBlankLines = true,
): MarkdownEdit | null {
  const lines = new DocLines(doc);
  const first = lines.lineAt(Math.min(sel.anchor, sel.head)).index;
  const last = lines.lineAt(Math.max(sel.anchor, sel.head)).index;
  const multiLine = last > first;
  const analyses: (T | null)[] = [];
  for (let index = first; index <= last; index++) {
    const text = lines.line(index).text;
    analyses.push(skipBlankLines && multiLine && !text.trim() ? null : analyze(text));
  }
  const changes: TextChange[] = [];
  let firstChange: { line: number; delta: number } | null = null;
  for (let index = first; index <= last; index++) {
    const analysis = analyses[index - first] ?? null;
    if (skipBlankLines && analysis === null) continue;
    const line = lines.line(index);
    const change = build(line.text, analysis);
    if (!change) continue;
    const toCh = change.toCh ?? change.fromCh;
    changes.push({ from: line.from + change.fromCh, to: line.from + toCh, insert: change.text });
    firstChange ??= { line: index, delta: change.text.length - (toCh - change.fromCh) };
  }
  if (!firstChange) return null;
  const caretLine = lines.lineAt(sel.head);
  if (
    sel.anchor === sel.head &&
    sel.head === caretLine.from &&
    caretLine.index === firstChange.line
  ) {
    const edit = makeEdit(changes, sel);
    const resultLine = new DocLines(applyMarkdownEdit(doc, edit)).line(firstChange.line);
    const pos = resultLine.from + Math.max(0, firstChange.delta);
    edit.selection = { anchor: pos, head: pos };
    return edit;
  }
  const normalized = normalizeChanges(changes);
  return { changes: normalized, selection: mapSelectionDefault(normalized, sel) };
}

/** Obsidian `toggleBulletList`. Numbered or task lines count as "missing" a bullet. */
export function toggleBulletList(doc: string, sel: EditorTextSelection): MarkdownEdit | null {
  let add = false;
  return processLines(
    doc,
    sel,
    (text) => {
      const prefix = matchListPrefix(text);
      if (!prefix.bullet || prefix.number || prefix.box) add = true;
      return prefix;
    },
    (_text, prefix) =>
      prefix
        ? { fromCh: 0, toCh: prefix.whole.length, text: prefix.lead + (add ? "- " : "") }
        : null,
  );
}

/** Obsidian `toggleNumberList`: always renumbers to `1. ` when adding. */
export function toggleNumberedList(doc: string, sel: EditorTextSelection): MarkdownEdit | null {
  let add = false;
  return processLines(
    doc,
    sel,
    (text) => {
      const prefix = matchListPrefix(text);
      if (!prefix.number) add = true;
      return prefix;
    },
    (_text, prefix) =>
      prefix
        ? { fromCh: 0, toCh: prefix.whole.length, text: prefix.lead + (add ? "1. " : "") }
        : null,
  );
}

/**
 * Obsidian `toggleCheckList()` without an argument. The mode is decided over
 * all lines: any line without a box → add `[ ] ` (Obsidian quirk: lines that
 * already had a box lose it in this mode); else any `[ ]` → check all; else
 * uncheck all. Lines without a list marker get `- `.
 */
export function toggleChecklist(doc: string, sel: EditorTextSelection): MarkdownEdit | null {
  let mode: 1 | 2 | 3 = 3;
  return processLines(
    doc,
    sel,
    (text) => {
      const prefix = matchListPrefix(text);
      if (mode > 2 && prefix.box === " ") mode = 2;
      if (mode > 1 && !prefix.box) mode = 1;
      return prefix;
    },
    (_text, prefix) => {
      if (!prefix) return null;
      const base = prefix.lead + (prefix.bullet || "- ");
      let text = base;
      if (mode === 1) {
        if (!prefix.box) text = base + "[ ] ";
      } else if (mode === 2) {
        text = base + "[x] ";
      } else {
        text = base + "[ ] ";
      }
      return { fromCh: 0, toCh: prefix.whole.length, text };
    },
  );
}

/** Obsidian `toggleBlockquote`: blank lines participate (they get `> ` too). */
export function toggleBlockquote(doc: string, sel: EditorTextSelection): MarkdownEdit | null {
  let add = false;
  return processLines(
    doc,
    sel,
    (text) => {
      const length = blockquotePrefixLength(text);
      if (length === 0) add = true;
      return length;
    },
    (_text, length) => {
      const prefixLength = length ?? 0;
      if (add) return prefixLength === 0 ? { fromCh: 0, text: "> " } : undefined;
      return { fromCh: 0, toCh: prefixLength, text: "" };
    },
    false,
  );
}

/** Obsidian `setHeading(level)`; level 0 (or less) removes, levels clamp to 6. */
export function setHeading(
  doc: string,
  sel: EditorTextSelection,
  level: number,
): MarkdownEdit | null {
  const normalized = level <= 0 ? 0 : clamp(Math.floor(level), 1, 6);
  const marker = normalized === 0 ? "" : "#".repeat(normalized) + " ";
  return processLines(
    doc,
    sel,
    (text) => HEADING_PREFIX.exec(text),
    (text, match) => {
      if (!match) return null;
      const lead = match[1] ?? "";
      const rest = match[3] ?? "";
      return { fromCh: lead.length, toCh: text.length - rest.length, text: marker };
    },
  );
}

function headingLevel(text: string): number {
  const marker = HEADING_PREFIX.exec(text)?.[2];
  return marker ? marker.length - 1 : 0;
}

/** Matrix extra: cycles the first selected line none → H1 → H2 → H3 → none for all lines. */
export function cycleHeading(doc: string, sel: EditorTextSelection): MarkdownEdit | null {
  const lines = new DocLines(doc);
  const current = headingLevel(lines.lineAt(Math.min(sel.anchor, sel.head)).text);
  const next = current >= 1 && current < 3 ? current + 1 : current === 0 ? 1 : 0;
  return setHeading(doc, sel, next);
}

// ---------------------------------------------------------------------------
// Enter / Shift-Enter
// ---------------------------------------------------------------------------

/**
 * Obsidian `newlineAndIndentContinueMarkdownList` (Enter with "smart lists").
 * Returns null where Obsidian falls back to CodeMirror's `newlineAndIndent`.
 * On a fenced-code line it delegates to `newlineAndIndentOnly` like Obsidian's
 * Enter keymap does.
 *
 * The inserted newline deliberately REPLACES the character before the caret
 * (`charAt(ch - 1) + "\n" + ...` from `ch - 1`), exactly as Obsidian does; the
 * change shape matters to mobile IME DOM diffing.
 */
export function continueMarkdownList(doc: string, sel: EditorTextSelection): MarkdownEdit | null {
  if (sel.anchor !== sel.head) return null;
  const lines = new DocLines(doc);
  const line = lines.lineAt(sel.head);
  if (codeBlockLineFlags(lines)[line.index]) return newlineAndIndentOnly(doc, sel);

  const text = line.text;
  const ch = sel.head - line.from;
  const current = matchListPrefix(text);
  if (!current.whole) return null;
  if (ch < current.whole.length || (!current.marker && !current.lead)) return null;

  // A continuation line (prefix only) inherits the list item above whose full
  // prefix has the same width.
  let item = current;
  if (!current.marker) {
    for (let index = line.index - 1; index >= 0; index--) {
      const above = matchListPrefix(lines.line(index).text);
      if (above.marker && above.whole.length === current.whole.length) {
        item = above;
        break;
      }
      if (above.whole.length < current.whole.length) break;
    }
  }
  const { lead, marker } = item;
  const changes: TextChange[] = [];
  const caret = sel.head;
  const at = (lineIndex: number, column: number) => lines.line(lineIndex).from + column;

  if (text.substring(item.whole.length).trim() === "") {
    // Empty item: remove one level of structure instead of continuing.
    if (!lead) {
      changes.push({ from: line.from, to: caret, insert: "" });
    } else if (lead.endsWith(">") || lead.endsWith("> ")) {
      if (marker) {
        changes.push({ from: at(line.index, lead.length), to: caret, insert: "" });
      } else {
        const quoteWidth = lead.endsWith(">") ? 1 : 2;
        const previous = line.index > 0 ? lines.line(line.index - 1) : null;
        if (previous && previous.text === lead) {
          changes.push(
            {
              from: at(previous.index, lead.length - quoteWidth),
              to: at(previous.index, lead.length),
              insert: "",
            },
            {
              from: at(line.index, lead.length - quoteWidth),
              to: at(line.index, lead.length),
              insert: "",
            },
          );
        } else {
          changes.push({
            from: at(line.index, lead.length - quoteWidth),
            to: at(line.index, lead.length),
            insert: "\n" + lead.substring(0, lead.length - quoteWidth),
          });
        }
      }
    } else if (lead.endsWith("\t")) {
      changes.push({
        from: at(line.index, lead.length - 1),
        to: at(line.index, lead.length),
        insert: "",
      });
    } else {
      let spaces = 0;
      while (spaces < 4 && lead.charAt(lead.length - spaces - 1) === " ") spaces++;
      changes.push(
        spaces > 0
          ? {
              from: at(line.index, lead.length - spaces),
              to: at(line.index, lead.length),
              insert: "",
            }
          : { from: line.from, to: at(line.index, lead.length), insert: "" },
      );
    }
  } else if (!marker) {
    changes.push({ from: caret - 1, to: caret, insert: text.charAt(ch - 1) + "\n" + lead });
  } else {
    let nextMarker = item.bullet;
    if (item.number) nextMarker = String(parseInt(item.number, 10) + 1) + item.delimiter;
    if (item.box) nextMarker += "[ ] ";
    // Splitting before text that itself starts with a list marker reuses it.
    const after = matchListPrefix(text.substring(ch));
    if (after.bullet) nextMarker = "";
    changes.push({
      from: caret - 1,
      to: caret,
      insert: text.charAt(ch - 1) + "\n" + lead + nextMarker,
    });
    if (after.lead) changes.push({ from: caret, to: caret + after.lead.length, insert: "" });
  }
  return { changes, selection: mapSelectionDefault(changes, sel) };
}

/**
 * Obsidian `newlineAndIndentOnly` (Shift-Enter, and Enter inside fenced code):
 * keeps the quote/indent prefix and replaces the list marker with spaces of
 * equal width (tabs count as four). null → caller inserts a plain "\n".
 */
export function newlineAndIndentOnly(doc: string, sel: EditorTextSelection): MarkdownEdit | null {
  if (sel.anchor !== sel.head) return null;
  const line = new DocLines(doc).lineAt(sel.head);
  const ch = sel.head - line.from;
  const prefix = matchListPrefix(line.text);
  if (!prefix.whole || ch < prefix.whole.length) return null;
  const padding = prefix.marker.replace(/\t/g, "    ").replace(/./g, " ");
  const changes: TextChange[] = [
    {
      from: sel.head - 1,
      to: sel.head,
      insert: line.text.charAt(ch - 1) + "\n" + prefix.lead + padding,
    },
  ];
  return { changes, selection: mapSelectionDefault(changes, sel) };
}

// ---------------------------------------------------------------------------
// Block insertions
// ---------------------------------------------------------------------------

/** Obsidian `insertBlock("```", "```")`: fences the touched lines; selection shifts by 4. */
export function insertCodeBlock(doc: string, sel: EditorTextSelection): MarkdownEdit {
  const lines = new DocLines(doc);
  const start = lines.lineAt(Math.min(sel.anchor, sel.head)).from;
  const end = lines.lineAt(Math.max(sel.anchor, sel.head)).to;
  const shift = "```".length + 1;
  return makeEdit(
    [
      { from: start, to: start, insert: "```\n" },
      { from: end, to: end, insert: "\n```" },
    ],
    { anchor: sel.anchor + shift, head: sel.head + shift },
  );
}

/** Obsidian `insertMarkdownLink`: `[selection]()`, caret in `()` or, when empty, in `[]`. */
export function insertMarkdownLink(doc: string, sel: EditorTextSelection): MarkdownEdit {
  const from = Math.min(sel.anchor, sel.head);
  const to = Math.max(sel.anchor, sel.head);
  const text = doc.slice(from, to);
  const caret = from + (from === to ? 1 : 1 + text.length + 2);
  return makeEdit([{ from, to, insert: "[" + text + "]()" }], { anchor: caret, head: caret });
}

// ---------------------------------------------------------------------------
// Quote-aware indentation (Obsidian `cZ` / `uZ` over `sZ`)
// ---------------------------------------------------------------------------

const INDENT_PREFIX = /^[\s>]+/;

/**
 * Obsidian `sZ`: runs `perLine` for every line the selection touches (a range
 * ending exactly at a line start excludes that line) and maps both selection
 * ends with assoc +1.
 */
function changeTouchedLines(
  doc: string,
  sel: EditorTextSelection,
  perLine: (line: DocLine, changes: TextChange[]) => void,
): MarkdownEdit | null {
  const lines = new DocLines(doc);
  const from = Math.min(sel.anchor, sel.head);
  const to = Math.max(sel.anchor, sel.head);
  const changes: TextChange[] = [];
  let lastLine = -1;
  for (let pos = from; pos <= to; ) {
    const line = lines.lineAt(pos);
    if (line.index > lastLine && (from === to || to > line.from)) {
      perLine(line, changes);
      lastLine = line.index;
    }
    pos = line.to + 1;
  }
  const normalized = normalizeChanges(changes);
  if (normalized.length === 0) return null;
  return {
    changes: normalized,
    selection: { anchor: mapPos(normalized, sel.anchor, 1), head: mapPos(normalized, sel.head, 1) },
  };
}

/** Obsidian `cZ` (indentMore): inserts `unit` after any `>` quote prefix. */
export function indentLines(
  doc: string,
  sel: EditorTextSelection,
  unit: string,
): MarkdownEdit | null {
  return changeTouchedLines(doc, sel, (line, changes) => {
    let insertAt = line.from;
    const prefix = INDENT_PREFIX.exec(line.text)?.[0];
    if (prefix) {
      let quote = prefix.lastIndexOf(">");
      if (quote !== -1) {
        if (prefix.charAt(quote + 1) === " ") quote++;
        insertAt = line.from + quote + 1;
      }
    }
    changes.push({ from: insertAt, to: insertAt, insert: unit });
  });
}

function countColumns(text: string, tabSize: number): number {
  let columns = 0;
  for (const char of text)
    columns = char === "\t" ? columns + tabSize - (columns % tabSize) : columns + 1;
  return columns;
}

/** CodeMirror `indentString`: tabs for whole tab stops when the unit is a tab. */
function indentString(columns: number, unit: string, tabSize: number): string {
  let result = "";
  let remaining = columns;
  let char = unit[0] ?? " ";
  if (char === "\t") {
    while (remaining >= tabSize) {
      result += "\t";
      remaining -= tabSize;
    }
    char = " ";
  }
  return result + char.repeat(Math.max(0, remaining));
}

/**
 * Obsidian `uZ` (indentLess): removes indentation before a leading `>`, or
 * shrinks the whitespace after the last `>` (or at line start) by one indent
 * unit measured in columns.
 */
export function outdentLines(
  doc: string,
  sel: EditorTextSelection,
  unit: string,
  tabSize = 4,
): MarkdownEdit | null {
  const unitColumns = unit.charCodeAt(0) === 9 ? tabSize * unit.length : unit.length;
  return changeTouchedLines(doc, sel, (line, changes) => {
    const prefix = INDENT_PREFIX.exec(line.text)?.[0];
    if (!prefix) return;
    const firstQuote = prefix.indexOf(">");
    if (firstQuote > 0) {
      changes.push({ from: line.from, to: line.from + firstQuote, insert: "" });
      return;
    }
    if (prefix === "> ") return;
    let lastQuote = prefix.lastIndexOf(">");
    if (lastQuote !== -1 && prefix.charAt(lastQuote + 1) === " ") lastQuote++;
    const whitespaceStart = lastQuote + 1;
    const whitespace = prefix.substring(whitespaceStart);
    if (!whitespace) return;
    const target = indentString(
      Math.max(0, countColumns(whitespace, tabSize) - unitColumns),
      unit,
      tabSize,
    );
    let common = 0;
    while (
      common < whitespace.length &&
      common < target.length &&
      whitespace.charCodeAt(common) === target.charCodeAt(common)
    ) {
      common++;
    }
    changes.push({
      from: line.from + whitespaceStart + common,
      to: line.from + prefix.length,
      insert: target.slice(common),
    });
  });
}

// ---------------------------------------------------------------------------
// Inline formatting (Obsidian `toggleMarkdownFormatting`)
// ---------------------------------------------------------------------------
