import {
  type EditorState,
  type Range,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  HighlightStyle,
  type LanguageSupport,
} from "@codemirror/language";
import { highlightTree } from "@lezer/highlight";
import { changedWordRange } from "../../review/diffWordModel";
import { diffContextFolds } from "../../review/diffContextModel";
import { diffSourceProjection } from "../../review/diffSourceModel";
import type { CodeLanguage } from "../../review/codeApi";

export const revealNavigationTarget = StateEffect.define<{
  from: number;
  to: number;
  id: number;
}>();

export const navigationTargetField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(revealNavigationTarget)) continue;
      next = Decoration.set([
        Decoration.mark({
          class: "cowboy-navigation-target",
          attributes: { "data-navigation-pulse": String(effect.value.id) },
        }).range(effect.value.from, effect.value.to),
      ]);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

class InlayHintWidget extends WidgetType {
  constructor(private readonly label: string) {
    super();
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cowboy-inlay-hint";
    span.textContent = this.label;
    return span;
  }
}

export function utf8OffsetToDocumentOffset(text: string, byteOffset: number): number {
  if (byteOffset <= 0) return 0;
  const bytes = new TextEncoder().encode(text);
  const end = Math.min(byteOffset, bytes.length);
  return new TextDecoder().decode(bytes.slice(0, end)).length;
}

export function languageDecorations(
  state: EditorState,
  language: CodeLanguage | undefined,
  diagnostics: boolean,
  inlayHints: boolean,
  semanticHighlighting: boolean,
): DecorationSet {
  if (!language) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  if (semanticHighlighting) {
    let row = 0;
    let column = 0;
    for (let index = 0; index + 4 < language.semanticTokens.length; index += 5) {
      const rowDelta = language.semanticTokens[index] ?? 0;
      const columnDelta = language.semanticTokens[index + 1] ?? 0;
      row += rowDelta;
      column = rowDelta === 0 ? column + columnDelta : columnDelta;
      if (row >= state.doc.lines) continue;
      const line = state.doc.line(row + 1);
      const from = Math.min(line.to, line.from + column);
      const to = Math.min(
        line.to,
        from + (language.semanticTokens[index + 2] ?? 0),
      );
      if (to > from) {
        ranges.push(
          Decoration.mark({
            class: `cowboy-semantic-token cowboy-semantic-${
              (language.semanticTokens[index + 3] ?? 0) % 6
            }`,
          }).range(from, to),
        );
      }
    }
  }
  if (diagnostics) {
    for (const diagnostic of language.diagnostics) {
      if (diagnostic.start.row >= state.doc.lines) continue;
      const startLine = state.doc.line(diagnostic.start.row + 1);
      const endLine = state.doc.line(
        Math.min(state.doc.lines, diagnostic.end.row + 1),
      );
      const from = Math.min(startLine.to, startLine.from + diagnostic.start.column);
      const to = Math.max(
        from,
        Math.min(endLine.to, endLine.from + diagnostic.end.column),
      );
      const diagnosticTo = Math.min(
        state.doc.length,
        Math.max(from < state.doc.length ? from + 1 : from, to),
      );
      if (diagnosticTo <= from) continue;
      ranges.push(
        Decoration.mark({
          class: `cowboy-diagnostic cowboy-diagnostic-${diagnostic.severity}`,
          attributes: { title: diagnostic.message },
        }).range(from, diagnosticTo),
      );
    }
  }
  if (inlayHints) {
    for (const hint of language.inlayHints) {
      const position = Math.min(
        state.doc.length,
        utf8OffsetToDocumentOffset(state.doc.toString(), hint.offset),
      );
      ranges.push(
        Decoration.widget({
          widget: new InlayHintWidget(hint.label),
          side: 1,
        }).range(position),
      );
    }
  }
  return Decoration.set(ranges, true);
}

export function diffLanguageDecorations(
  text: string,
  language: LanguageSupport,
  highlighter: HighlightStyle,
): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const projection = diffSourceProjection(text);
  const tree = language.language.parser.parse(projection);
  highlightTree(tree, highlighter, (from, to, classes) => {
    if (to > from) {
      ranges.push(Decoration.mark({ class: classes }).range(from, to));
    }
  });
  return Decoration.set(ranges, true);
}

function diffDecorations(view: EditorView): ReturnType<typeof Decoration.set> {
  const decorations = [];
  for (const range of view.visibleRanges) {
    let position = view.state.doc.lineAt(range.from).from;
    while (position <= range.to) {
      const line = view.state.doc.lineAt(position);
      const first = line.text[0];
      const className = first === "+" && !line.text.startsWith("+++")
        ? "cowboy-diff-added"
        : first === "-" && !line.text.startsWith("---")
        ? "cowboy-diff-removed"
        : line.text.startsWith("@@")
        ? "cowboy-diff-hunk"
        : "";
      if (className) {
        decorations.push(
          Decoration.line({ class: className }).range(line.from),
        );
      }
      if (
        first === "-" &&
        !line.text.startsWith("---") &&
        line.number < view.state.doc.lines
      ) {
        const next = view.state.doc.line(line.number + 1);
        if (next.text.startsWith("+") && !next.text.startsWith("+++")) {
          const changed = changedWordRange(
            line.text.slice(1),
            next.text.slice(1),
          );
          if (changed) {
            if (changed.removedTo > changed.removedFrom) {
              decorations.push(
                Decoration.mark({ class: "cowboy-diff-word-removed" }).range(
                  line.from + 1 + changed.removedFrom,
                  line.from + 1 + changed.removedTo,
                ),
              );
            }
            if (changed.addedTo > changed.addedFrom) {
              decorations.push(
                Decoration.mark({ class: "cowboy-diff-word-added" }).range(
                  next.from + 1 + changed.addedFrom,
                  next.from + 1 + changed.addedTo,
                ),
              );
            }
          }
        }
      }
      if (line.to >= view.state.doc.length) break;
      position = line.to + 1;
    }
  }
  return Decoration.set(decorations, true);
}

export const diffView = ViewPlugin.fromClass(
  class {
    decorations;

    constructor(view: EditorView) {
      this.decorations = diffDecorations(view);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = diffDecorations(update.view);
      }
    }
  },
  { decorations: (value) => value.decorations },
);

const expandContext = StateEffect.define<number>();

class ContextFoldWidget extends WidgetType {
  constructor(
    private readonly hiddenLines: number,
    private readonly from: number,
  ) {
    super();
  }

  toDOM(view: EditorView): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cowboy-diff-context-fold";
    button.textContent = `⋯ ${this.hiddenLines} unchanged lines`;
    button.addEventListener("click", () => {
      view.dispatch({ effects: expandContext.of(this.from) });
    });
    return button;
  }
}

interface ContextFoldState {
  decorations: DecorationSet;
  expanded: ReadonlySet<number>;
}

function buildContextDecorations(
  state: EditorState,
  expanded: ReadonlySet<number>,
): DecorationSet {
  const ranges = diffContextFolds(state.doc.toString())
    .map((fold) => {
      const from = state.doc.line(fold.fromLine).from;
      const to = state.doc.line(fold.toLine).to;
      if (expanded.has(from)) return undefined;
      return Decoration.replace({
        block: true,
        widget: new ContextFoldWidget(fold.hiddenLines, from),
      }).range(from, to);
    })
    .filter((range) => range !== undefined);
  return Decoration.set(ranges, true);
}

export const contextFolding = StateField.define<ContextFoldState>({
  create(state) {
    const expanded = new Set<number>();
    return {
      decorations: buildContextDecorations(state, expanded),
      expanded,
    };
  },
  update(value, transaction) {
    const expanded = transaction.docChanged
      ? new Set<number>()
      : new Set(value.expanded);
    let changed = transaction.docChanged;
    for (const effect of transaction.effects) {
      if (effect.is(expandContext)) {
        expanded.add(effect.value);
        changed = true;
      }
    }
    return changed
      ? {
        decorations: buildContextDecorations(transaction.state, expanded),
        expanded,
      }
      : value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
});
