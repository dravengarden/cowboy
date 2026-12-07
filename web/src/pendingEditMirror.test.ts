import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import type { Attachment } from "./attachments";
import { pendingEditFingerprint, samePendingEditContent } from "./pendingEditMirror";

test("fingerprints preserve the legacy encoding and serialize each immutable block once", () => {
  let reads = 0;
  const attachment: Attachment = {
    id: "a", name: "shot.png", mimeType: "image/png", isImage: true,
    block: { type: "image", get data() { reads += 1; return "QUJD".repeat(1000); }, mimeType: "image/png" },
  };
  const text = 'quote "\n中文';
  const expected = JSON.stringify([text, [attachment.block]]);
  reads = 0;
  assertEquals(pendingEditFingerprint(text, [attachment]), expected);
  assertEquals(pendingEditFingerprint(text, [{ ...attachment }]), expected);
  assertEquals(samePendingEditContent(text, [attachment], text + "x", [attachment]), false);
  assertEquals(samePendingEditContent(text, [attachment], text, [{ ...attachment }]), true);
  assertEquals(reads, 1);
  const clone = { ...attachment, block: { ...attachment.block } };
  assertEquals(samePendingEditContent(text, [attachment], text, [clone]), true);
  assertEquals(samePendingEditContent(text, [attachment], text, []), false);
});
