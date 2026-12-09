import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  artifactRevision,
  compileArtifactNotes,
  metadataFields,
  viewerKind,
} from "./artifactModel";
import type { ArtifactFileResponse } from "../../api/artifactBrowserApi";
const file = (name: string, text = "example"): ArtifactFileResponse => ({
  name,
  path: name,
  kind: "file",
  size: null,
  mtime_ms: null,
  mime_hint: "text/plain",
  truncated: false,
  encoding: "utf8",
  text,
});
test("selects all text viewer types and remote metadata remains nullable", () => {
  for (const [name, kind] of [
    ["plan.md", "markdown"],
    ["item.ts", "metadata"],
    ["a.jsonl", "json"],
    ["run.log", "log"],
    ["a.patch", "diff"],
    ["a.rs", "code"],
  ] as const)
    assert.equal(viewerKind(file(name)), kind);
  assert.equal(
    viewerKind({ ...file("a.png"), encoding: "base64", base64: "abc", mime_hint: "image/png" }),
    "image",
  );
  assert.equal(viewerKind({ ...file("a.bin"), encoding: "binary" }), "binary");
  assert.notEqual(artifactRevision(file("a", "first")), artifactRevision(file("a", "second")));
});
test("metadata is parsed as text and notes compile across files", () => {
  assert.deepEqual(
    metadataFields('export default { title: "Example", projects: ["one", "two"] }'),
    [
      ["title", "Example"],
      ["projects", "one, two"],
    ],
  );
  const note = {
    id: "1",
    revision: "r1",
    blockHash: "",
    occurrence: 0,
    readingMode: "en" as const,
    section: "Heading",
    quote: "quoted",
    comment: "change",
    resolved: false,
  };
  const compiled = compileArtifactNotes({
    a: { revision: "r1", notes: [note] },
    b: { revision: "r2", notes: [note] },
  });
  assert.ok(compiled.includes("a @ r1"));
  assert.ok(compiled.includes("b @ r2"));
});
