import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  commitTranscriptSearch,
  initialTranscriptVimState,
  stepTranscriptVim,
  type TranscriptMotionGeometry,
  type TranscriptVimState,
  TranscriptVimText,
  transcriptVisualLine,
  transcriptYankRange,
  transcriptYankText,
} from "./transcriptVimMotions";

function keys(
  doc: TranscriptVimText,
  state: TranscriptVimState,
  strokes: readonly string[],
  geometry?: TranscriptMotionGeometry,
) {
  for (const key of strokes) state = stepTranscriptVim(doc, state, key, geometry).state;
  return state;
}

function move(doc: TranscriptVimText, head: number, ...strokes: string[]) {
  return keys(doc, initialTranscriptVimState(doc, head), strokes).head;
}

function selected(doc: TranscriptVimText, state: TranscriptVimState) {
  return transcriptYankText(doc, transcriptYankRange(doc, state));
}

test("small words segment CJK but keep Vim code and punctuation classes; WORDs ignore punctuation", () => {
  const doc = new TranscriptVimText("hello 世界 test_foo.bar(99)! 朋友");
  const { text } = doc;
  assert.equal(move(doc, 0, "w"), text.indexOf("世界"));
  assert.equal(move(doc, 0, "2", "w"), text.indexOf("test_foo"));
  assert.equal(move(doc, text.indexOf("test_foo"), "w"), text.indexOf("."));
  assert.equal(move(doc, text.indexOf("test_foo"), "2", "w"), text.indexOf("bar"));
  assert.equal(move(doc, text.indexOf("test_foo"), "W"), text.indexOf("朋友"));
  assert.equal(move(doc, text.indexOf("bar") + 1, "b"), text.indexOf("bar"));
  assert.equal(move(doc, text.indexOf("bar"), "B"), text.indexOf("test_foo"));
  assert.equal(move(doc, text.indexOf("世界"), "e"), text.indexOf("界"));
  assert.equal(move(doc, text.indexOf("test_foo"), "E"), text.indexOf("!"));
  assert.equal(move(doc, text.indexOf("朋友"), "b"), text.indexOf(")!"));
});

test("UTF-16 cursor positions always cover graphemes, including combining marks and emoji", () => {
  const doc = new TranscriptVimText("a\u0301👩‍💻中z");
  const emoji = doc.text.indexOf("👩");
  const china = doc.text.indexOf("中");
  assert.equal(move(doc, 0, "l"), emoji);
  assert.equal(move(doc, emoji, "ArrowRight"), china);
  assert.equal(move(doc, china, "ArrowLeft"), emoji);
  assert.equal(move(doc, 0, "9", "l"), doc.text.indexOf("z"));
  assert.equal(selected(doc, keys(doc, initialTranscriptVimState(doc, emoji), ["v"])), "👩‍💻");
  assert.equal(doc.previous(1), 0);
});

function geometryFor(
  doc: TranscriptVimText,
  ranges: readonly [number, number][],
): TranscriptMotionGeometry {
  return {
    pageHeight: 60,
    charRect(offset) {
      const line = ranges.findIndex(([from, to]) => offset >= from && offset < to);
      if (line < 0) return null;
      const left = (offset - ranges[line]![0]) * 10;
      const top = line * 20;
      return { left, right: left + 10, top, bottom: top + 16 };
    },
  };
}

test("j/k cross soft wraps, retain desired X across short lines, and honor counts", () => {
  const doc = new TranscriptVimText("abcdefghij\nxy\nabcdef");
  const geometry = geometryFor(doc, [
    [0, 4],
    [4, 8],
    [8, 10],
    [11, 13],
    [14, 20],
  ]);
  let state = initialTranscriptVimState(doc, 2);
  assert.deepEqual(transcriptVisualLine(doc, 5, geometry), { from: 4, to: 8 });
  state = keys(doc, state, ["2", "j"], geometry);
  assert.equal(state.head, 9);
  assert.equal(state.desiredX, 20);
  state = keys(doc, state, ["ArrowDown", "j"], geometry);
  assert.equal(state.head, 16);
  state = keys(doc, state, ["3", "k"], geometry);
  assert.equal(state.head, 6);
  state = keys(doc, state, ["h", "k"], geometry);
  assert.equal(state.head, 1);
  assert.equal(state.desiredX, 10);
  assert.equal(keys(doc, initialTranscriptVimState(doc, 6), ["0"], geometry).head, 4);
  assert.equal(keys(doc, initialTranscriptVimState(doc, 6), ["$"], geometry).head, 7);
  assert.equal(keys(doc, initialTranscriptVimState(doc, 2), ["Ctrl+d"], geometry).head, 9);
});

test("logical-line fallback retains the original column, handles blanks and first nonblank", () => {
  const doc = new TranscriptVimText("  long\nx\n\n  wide\n  tail");
  let state = initialTranscriptVimState(doc, 5);
  state = keys(doc, state, ["j"]);
  assert.equal(state.head, doc.text.indexOf("x"));
  state = keys(doc, state, ["j"]);
  assert.equal(doc.text[state.head], "\n");
  state = keys(doc, state, ["j"]);
  assert.equal(state.head, doc.text.indexOf("wide") + 3);
  assert.equal(keys(doc, state, ["^"]).head, doc.text.indexOf("wide"));
  assert.equal(keys(doc, state, ["0"]).head, doc.text.indexOf("  wide"));
  assert.equal(move(doc, state.head, "$"), doc.text.indexOf("wide") + 3);
  assert.equal(move(doc, state.head, "g", "g"), 0);
  assert.equal(move(doc, 0, "G"), doc.text.length - 1);
  assert.equal(move(doc, 0, "3", "g", "g"), doc.text.indexOf("\n\n") + 1);
  assert.equal(move(doc, state.head, "1", "G"), 0);
  assert.equal(move(doc, 0, "Ctrl+d"), doc.text.indexOf("tail") - 2);
});

test("character find is line-bounded, counted, repeatable and reversible", () => {
  const doc = new TranscriptVimText("a,x,x,x\n,x");
  let state = keys(doc, initialTranscriptVimState(doc), ["2", "f", "x"]);
  assert.equal(state.head, 4);
  state = keys(doc, state, [";"]);
  assert.equal(state.head, 6);
  assert.equal(keys(doc, state, [";"]).head, 6);
  assert.equal(keys(doc, state, [","]).head, 4);
  assert.equal(move(doc, 6, "F", ","), 5);
  assert.equal(move(doc, 6, "T", ","), 6);
  state = keys(doc, initialTranscriptVimState(doc), ["t", "x"]);
  assert.equal(state.head, 1);
  assert.equal(keys(doc, state, [";"]).head, 3);
  assert.equal(keys(doc, state, ["2", ";"]).head, 5);
  assert.equal(move(new TranscriptVimText("a中b中"), 0, "f", "中"), 1);
});

test("bracket and quote matching uses the actual nesting and escaped quotes", () => {
  const doc = new TranscriptVimText('func(a[b(c)]) "a\\"b"');
  assert.equal(move(doc, doc.text.indexOf("("), "%"), doc.text.lastIndexOf(")"));
  assert.equal(move(doc, doc.text.indexOf("["), "%"), doc.text.indexOf("]"));
  assert.equal(move(doc, doc.text.indexOf("c") + 0, "%"), doc.text.lastIndexOf(")"));
  const quote = doc.text.indexOf('"');
  assert.equal(move(doc, quote, "%"), doc.text.lastIndexOf('"'));
  assert.equal(move(doc, doc.text.lastIndexOf('"'), "%"), quote);
});

test("Visual text objects select exact inner/around words, code symbols and nested delimiters", () => {
  const doc = new TranscriptVimText("foo.bar  call(x, [inner]) 'raw' `code` \"hi\" {yes}");
  const object = (at: string, ...strokes: string[]) =>
    selected(
      doc,
      keys(doc, initialTranscriptVimState(doc, doc.text.indexOf(at)), ["v", ...strokes]),
    );
  assert.equal(object("bar", "i", "w"), "bar");
  assert.equal(object("bar", "a", "w"), "bar  ");
  assert.equal(object("bar", "i", "W"), "foo.bar");
  assert.equal(object("bar", "a", "W"), "foo.bar  ");
  assert.equal(object("inner", "i", "["), "inner");
  assert.equal(object("inner", "a", "["), "[inner]");
  assert.equal(object("inner", "i", "("), "x, [inner]");
  assert.equal(object("inner", "a", "("), "(x, [inner])");
  assert.equal(object("raw", "i", "'"), "raw");
  assert.equal(object("raw", "a", "'"), "'raw'");
  assert.equal(object("code", "i", "`"), "code");
  assert.equal(object("code", "a", "`"), "`code`");
  assert.equal(object("hi", "i", '"'), "hi");
  assert.equal(object("hi", "a", '"'), '"hi"');
  assert.equal(object("yes", "i", "{"), "yes");
  assert.equal(object("yes", "a", "{"), "{yes}");
});

test("paragraph motions and objects follow the DOM's block ranges, not wrapped lines", () => {
  const doc = new TranscriptVimText("first\nsecond\n  code\n  line", [
    { from: 0, to: 5 },
    { from: 6, to: 12 },
    { from: 13, to: 26 },
  ]);
  assert.equal(move(doc, 0, "}"), 6);
  assert.equal(move(doc, 0, "2", "}"), 13);
  assert.equal(move(doc, 18, "{"), 13);
  assert.equal(move(doc, 13, "{"), 6);
  const state = initialTranscriptVimState(doc, 7);
  assert.equal(selected(doc, keys(doc, state, ["v", "i", "p"])), "second");
  assert.equal(selected(doc, keys(doc, state, ["v", "a", "p"])), "second\n");
});

test("mouse adoption is inclusive in either direction; o, v/V, Escape and yank unwind", () => {
  const doc = new TranscriptVimText("one two\nthree");
  const forward = initialTranscriptVimState(doc, 0, { anchor: 4, focus: 7 });
  assert.equal(forward.mode, "visual");
  assert.equal(selected(doc, forward), "two");
  const backwards = initialTranscriptVimState(doc, 0, { anchor: 7, focus: 4 });
  assert.deepEqual(transcriptYankRange(doc, backwards), {
    from: 4,
    to: 7,
    linewise: false,
    backwards: true,
  });
  assert.equal(keys(doc, backwards, ["o"]).head, 6);
  assert.equal(selected(doc, keys(doc, backwards, ["o"])), "two");
  const line = keys(doc, forward, ["V", "j"]);
  assert.equal(line.mode, "visual-line");
  assert.equal(selected(doc, line), "one two\nthree\n");
  assert.equal(stepTranscriptVim(doc, line, "Enter").effect, "yank");
  const caret = keys(doc, line, ["Escape"]);
  assert.equal(caret.mode, "caret");
  assert.equal(stepTranscriptVim(doc, caret, "Escape").effect, "exit");
  assert.equal(stepTranscriptVim(doc, caret, "q").effect, "exit");
  assert.equal(stepTranscriptVim(doc, caret, "y").effect, "yank");
  assert.equal(keys(doc, caret, ["v", "v"]).mode, "caret");
  assert.equal(keys(doc, caret, ["V", "V"]).mode, "caret");
  assert.equal(keys(doc, forward, ["f", "Escape"]).mode, "visual");
  assert.equal(keys(doc, forward, ["3", "Escape"]).count, 0);
});

test("linewise yanks use painted line boundaries (including a single soft-wrap line)", () => {
  const doc = new TranscriptVimText("abcdefgh\nxy");
  const geometry = geometryFor(doc, [
    [0, 4],
    [4, 8],
    [9, 11],
  ]);
  const caret = initialTranscriptVimState(doc, 5);
  const range = transcriptYankRange(doc, caret, geometry);
  assert.deepEqual(range, { from: 4, to: 9, backwards: false, linewise: true });
  assert.equal(transcriptYankText(doc, range), "efgh\n");
  const prefix = transcriptYankRange(doc, initialTranscriptVimState(doc, 1), geometry);
  assert.equal(transcriptYankText(doc, prefix), "abcd\n");
});

test("in-message search locks a literal match, retains Visual anchor, wraps n/N and rejects misses", () => {
  const doc = new TranscriptVimText("a 中 hello 中 end 中");
  let state = keys(doc, initialTranscriptVimState(doc), ["v"]);
  assert.equal(stepTranscriptVim(doc, state, "/").effect, "search");
  assert.equal(commitTranscriptSearch(doc, state, "missing"), null);
  state = commitTranscriptSearch(doc, state, "中")!;
  assert.equal(state.head, doc.text.indexOf("中"));
  assert.equal(state.anchor, 0);
  state = keys(doc, state, ["2", "n"]);
  assert.equal(state.head, doc.text.lastIndexOf("中"));
  state = keys(doc, state, ["n"]);
  assert.equal(state.head, doc.text.indexOf("中"));
  assert.equal(keys(doc, state, ["N"]).head, doc.text.lastIndexOf("中"));
  for (const key of ["F", "G", "V", "M", "T", "B", "L", "o"]) {
    // The pure grammar has no workspace/message side effect.
    assert.equal(stepTranscriptVim(doc, state, key).effect, undefined);
  }
});

test("vertical motion follows physical Y across independently wrapped table cells", () => {
  const doc = new TranscriptVimText("abcd\tefgh\nijkl");
  const positions = [
    [0, 0],
    [10, 0],
    [0, 20],
    [10, 20],
    [20, 20],
    [100, 0],
    [110, 0],
    [100, 20],
    [110, 20],
    null,
    [0, 40],
    [40, 40],
    [100, 40],
    [110, 40],
  ];
  const geometry: TranscriptMotionGeometry = {
    pageHeight: 80,
    charRect(offset) {
      const point = positions[offset];
      if (!point) return null;
      const [left, top] = point as [number, number];
      return { left, right: left + 10, top, bottom: top + 16 };
    },
  };
  let state = initialTranscriptVimState(doc, 5);
  state = keys(doc, state, ["j"], geometry);
  assert.equal(state.head, 7);
  state = keys(doc, state, ["j"], geometry);
  assert.equal(state.head, 12);
  state = keys(doc, state, ["2", "k"], geometry);
  assert.equal(state.head, 5);
  assert.equal(keys(doc, initialTranscriptVimState(doc, 2), ["j"], geometry).head, 10);
});
