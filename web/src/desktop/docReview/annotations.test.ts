import { test } from "bun:test";
import assert from "node:assert/strict";
import { annotationKey, compileReviewText, reviewSections } from "./annotations";
test("review keys distinguish document and revision", () => {
  assert.notEqual(annotationKey("a", "1"), annotationKey("a", "2"));
  assert.notEqual(annotationKey("a", "1"), annotationKey("b", "1"));
});
test("quotes multiline passages and excludes resolved notes", () => {
  const result = compileReviewText("plan.md", "rev", [
    { id: "1", section: "Plan", quote: "first\nsecond", comment: "Clarify", resolved: false },
    { id: "2", section: "Done", quote: "old", comment: "resolved note", resolved: true },
  ]);
  assert.ok(result.includes("plan.md @ rev"));
  assert.ok(result.includes("> first\n> second"));
  assert.ok(!result.includes("resolved note"));
  assert.deepEqual(reviewSections("# One\nText\n## Two\nMore").map(s => s.section), ["One", "Two"]);
});
