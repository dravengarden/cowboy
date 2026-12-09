import { test } from "bun:test";
import assert from "node:assert/strict";
import { annotationKey, compileReviewText, reanchorNotes, type ReviewNote } from "./annotations";
import { segmentDocument } from "./blockSegmenter";

const note = (overrides: Partial<ReviewNote> = {}): ReviewNote => ({
  id: "1",
  revision: "old",
  section: "Plan",
  quote: "first\nsecond",
  blockHash: "",
  occurrence: 0,
  comment: "Clarify",
  resolved: false,
  readingMode: "en",
  ...overrides,
});

test("v2 key follows session and document, not a revision", () => {
  assert.equal(
    annotationKey("sess-a", "specs/test.md"),
    "cowboy:doc-review:v2:sess-a:specs/test.md",
  );
  assert.notEqual(annotationKey("sess-a", "spec.md"), annotationKey("sess-b", "spec.md"));
  assert.notEqual(annotationKey("sess-a", "spec.md"), annotationKey("sess-a", "other.md"));
});
test("quotes multiline canonical passages and excludes resolved notes", () => {
  const result = compileReviewText("plan.md", "rev", [
    note(),
    note({ id: "2", comment: "resolved note", resolved: true }),
  ]);
  assert.ok(result.includes("plan.md @ rev"));
  assert.ok(result.includes("> first\n> second"));
  assert.ok(!result.includes("resolved note"));
});
test("exact occurrences, fuzzy changes and orphans retain their original English quote", async () => {
  const original = await segmentDocument(
    "# Plan\n\nSame.\n\nSame.\n\nThe original delivery must retain all notes.",
  );
  const duplicate = original.blocks[2]!;
  const changed = original.blocks[3]!;
  const notes = [
    note({
      quote: duplicate.enMarkdown,
      blockHash: duplicate.blockHash,
      occurrence: duplicate.occurrence,
    }),
    note({ id: "2", quote: changed.enMarkdown, blockHash: changed.blockHash }),
    note({ id: "3", quote: "Completely unrelated discarded passage." }),
  ];
  const edited = await segmentDocument(
    "# Plan\n\nInserted.\n\nSame.\n\nSame.\n\nThe updated delivery must retain all notes.",
  );
  const anchored = reanchorNotes(notes, edited.blocks);
  assert.equal(anchored[0]?.blockIndex, 3);
  assert.equal(anchored[1]?.blockIndex, 4);
  assert.equal(anchored[1]?.quote, changed.enMarkdown);
  assert.equal(anchored[2]?.orphaned, true);
  assert.match(compileReviewText("a", "new", anchored), /orphaned/);
});
test("Chinese comments include a bounded translated view but canonical quotes remain English", () => {
  const compiled = compileReviewText("spec.md", "new", [
    note({
      readingMode: "zh",
      translatedQuote: "中文".repeat(1000),
      quote: "MUST retain notes",
      comment: "请澄清",
    }),
  ]);
  assert.match(compiled, /^The reviewer read a machine-translated Chinese view/);
  assert.match(compiled, /canonical source of truth in Git is English/);
  assert.match(compiled, /> MUST retain notes/);
  assert.match(compiled, /Translated view seen by reviewer:/);
  assert.ok(compiled.length < 1800);
  assert.match(compiled, /请澄清/);
});
