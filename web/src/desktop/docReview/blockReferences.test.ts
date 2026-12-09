import { test } from "bun:test";
import assert from "node:assert/strict";
import { markdownWithDefinitions, verificationAnchors } from "./blockReferences";
import { parseDocument } from "./blockSegmenter";

test("reference links share canonical definitions and repeated footnotes point to one canonical row", () => {
  const doc = parseDocument(
    "See [link][dest].[^one]\n\nAgain[^one] and `[^one]`.\n\n[dest]: https://example.test\n\n[^one]: Note",
  );
  const first = markdownWithDefinitions(doc.blocks[0]!.enMarkdown, doc.definitions);
  const second = markdownWithDefinitions(doc.blocks[1]!.enMarkdown, doc.definitions);
  assert.match(first, /\[link\]\[dest\]/);
  assert.match(first, /\[dest\]: https:\/\/example.test/);
  assert.match(first, /#doc-footnote-3/);
  assert.match(second, /#doc-footnote-3/);
  assert.match(second, /`\[\^one\]`/);
  assert.ok(!first.includes("[^one]: Note"));
  assert.ok(!second.includes("[^one]: Note"));
});
test("verification anchors expose declared type and file hints, not a fabricated pass", () => {
  assert.deepEqual(
    verificationAnchors(
      "- Verified-by: `test:src/a.test.ts::roundtrip`\n- Verified-by: `check:structure-check`\n- Verified-by: `manual:inspect`",
    ),
    [
      { kind: "test", identity: "src/a.test.ts::roundtrip", path: "src/a.test.ts" },
      { kind: "check", identity: "structure-check", path: "justfile" },
      { kind: "manual", identity: "inspect" },
    ],
  );
});
